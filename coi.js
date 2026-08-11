// Registers the cross-origin isolation service worker and reloads once so its headers
// apply to the document.
//
// A service worker cannot affect the navigation response that loaded it, so the first
// visit is never isolated. One reload after the worker takes control is unavoidable; the
// guard below makes sure it is also the maximum, because an isolation failure that keeps
// reloading is far worse than an un-isolated page.
//
// Derived from coi-serviceworker by Guido Zuidhof (MIT).

(() => {
    const LOADS_KEY = "coi-probe-loads";
    const RELOAD_FLAG = "coi-probe-reloaded";
    const RESET_PARAMETER = "coi-probe-reset";

    // Remove the reset marker before registration can trigger the bootstrap reload. The
    // retiring worker uses it only for the navigation that must escape its control.
    const documentUrl = new URL(globalThis.location.href);
    const resetting = documentUrl.searchParams.has(RESET_PARAMETER);
    if (resetting) {
        documentUrl.searchParams.delete(RESET_PARAMETER);
        globalThis.history.replaceState(null, "", documentUrl);

        // A COOP browsing-context-group switch can restore the sessionStorage snapshot
        // from before resetCoiProbe removed this flag. The URL marker is authoritative.
        sessionStorage.removeItem(RELOAD_FLAG);
    }

    // Count synchronously: Chromium can install, claim, and reload before deferred body
    // scripts run, but every document executes this blocking head script.
    const documentLoad = Number(localStorage.getItem(LOADS_KEY) ?? "0") + 1;
    localStorage.setItem(LOADS_KEY, String(documentLoad));

    const state = {
        documentLoad,
        isolated: globalThis.crossOriginIsolated === true,
        hasServiceWorker: "serviceWorker" in navigator,
        controlled: Boolean(navigator.serviceWorker?.controller),
        reloadedThisSession: sessionStorage.getItem(RELOAD_FLAG) === "1",
        action: "none",
        error: null,
    };
    globalThis.coiState = state;

    globalThis.resetCoiProbe = async () => {
        localStorage.removeItem(LOADS_KEY);
        sessionStorage.removeItem(RELOAD_FLAG);

        const registrations = (await navigator.serviceWorker?.getRegistrations()) ?? [];
        await Promise.all(registrations.map((registration) => registration.unregister()));

        // Chromium lets an unregistered worker control its existing client until that
        // client unloads. Ask that retiring worker to pass one navigation through without
        // isolation headers, producing a genuinely uncontrolled bootstrap document.
        const resetUrl = new URL(globalThis.location.href);
        resetUrl.searchParams.set(RESET_PARAMETER, "1");
        globalThis.location.replace(resetUrl);
    };

    const report = () => globalThis.dispatchEvent(new CustomEvent("coi-state"));
    let reloadRequested = false;
    const reloadForIsolation = () => {
        if (reloadRequested) {
            return;
        }

        reloadRequested = true;
        sessionStorage.setItem(RELOAD_FLAG, "1");
        state.action = "reloading";
        report();
        globalThis.location.replace(globalThis.location.href);
    };

    if (state.isolated) {
        state.action = "already-isolated";
        report();
        return;
    }

    if (!state.hasServiceWorker) {
        // Firefox private windows and some embedded webviews have no service workers at
        // all. Isolation is simply unavailable; the caller must cope.
        state.action = "no-service-worker";
        report();
        return;
    }

    if (state.reloadedThisSession) {
        // A reload already happened and the page is still not isolated. Reloading again
        // would loop, so stop and let the caller run un-isolated.
        state.action = "gave-up-after-reload";
        report();
        return;
    }

    navigator.serviceWorker
        .register("./coi-sw.js", { scope: "./" })
        .then((registration) => {
            state.action = "registered";
            report();

            // controllerchange fires once the worker takes control of this client, which
            // is the earliest point at which a reload would be served with the headers.
            navigator.serviceWorker.addEventListener("controllerchange", reloadForIsolation);

            // An already-active worker from a previous visit never fires
            // controllerchange, so reload directly instead of waiting for an event that
            // will not arrive.
            if (registration.active && !navigator.serviceWorker.controller) {
                reloadForIsolation();
            }
        })
        .catch((error) => {
            state.action = "registration-failed";
            state.error = String(error);
            report();
        });
})();
