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
    const RELOAD_FLAG = "coi-probe-reloaded";

    // Recorded before anything else so the probe page can tell a genuine second visit
    // apart from the automatic reload this script performs.
    const state = {
        isolated: globalThis.crossOriginIsolated === true,
        hasServiceWorker: "serviceWorker" in navigator,
        controlled: Boolean(navigator.serviceWorker?.controller),
        reloadedThisSession: sessionStorage.getItem(RELOAD_FLAG) === "1",
        action: "none",
        error: null,
    };
    globalThis.coiState = state;

    const report = () => globalThis.dispatchEvent(new CustomEvent("coi-state"));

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
            navigator.serviceWorker.addEventListener("controllerchange", () => {
                sessionStorage.setItem(RELOAD_FLAG, "1");
                globalThis.location.reload();
            });

            // An already-active worker from a previous visit never fires
            // controllerchange, so reload directly instead of waiting for an event that
            // will not arrive.
            if (registration.active && !navigator.serviceWorker.controller) {
                sessionStorage.setItem(RELOAD_FLAG, "1");
                globalThis.location.reload();
            }
        })
        .catch((error) => {
            state.action = "registration-failed";
            state.error = String(error);
            report();
        });
})();
