// Service worker that adds the cross-origin isolation headers a static host cannot send.
//
// GitHub Pages serves fixed headers, so COOP/COEP can never be set at the origin. A
// service worker can synthesise them on the responses it serves, including the navigation
// response for the document itself, which is what makes the page cross-origin isolated
// and unlocks SharedArrayBuffer.
//
// Derived from coi-serviceworker by Guido Zuidhof (MIT). Two deliberate differences:
//
//   1. require-corp is used unconditionally rather than probing for COEP credentialless.
//      That probe is the source of a long-standing Safari bug in the original, and it buys
//      nothing here: every asset this site loads is same-origin, which is exactly the case
//      require-corp already handles.
//   2. Reload behaviour lives entirely in coi.js and happens at most once per session, so
//      a failure to isolate degrades to an un-isolated page instead of a reload loop.

self.addEventListener("install", () => {
    self.skipWaiting();
});

self.addEventListener("activate", (event) => {
    event.waitUntil(self.clients.claim());
});

self.addEventListener("fetch", (event) => {
    const request = event.request;

    // unregister() does not stop a worker from controlling its current client. The probe's
    // reset flow uses one unmodified navigation to leave that retiring controller behind.
    if (
        request.mode === "navigate" &&
        new URL(request.url).searchParams.has("coi-probe-reset")
    ) {
        event.respondWith(fetch(request));
        return;
    }

    // Chrome issues range requests with this cache mode during media playback, and a
    // service worker is not permitted to respond to them. Passing them through untouched
    // is required; responding throws.
    if (request.cache === "only-if-cached" && request.mode !== "same-origin") {
        return;
    }

    event.respondWith(
        fetch(request)
            .then((response) => {
                // Opaque responses have an immutable, empty header list.
                if (response.status === 0) {
                    return response;
                }

                const headers = new Headers(response.headers);
                headers.set("Cross-Origin-Embedder-Policy", "require-corp");
                headers.set("Cross-Origin-Opener-Policy", "same-origin");
                headers.set("Cross-Origin-Resource-Policy", "same-origin");

                return new Response(response.body, {
                    status: response.status,
                    statusText: response.statusText,
                    headers,
                });
            })
            .catch((error) => {
                console.error("[coi-sw]", error);
                throw error;
            })
    );
});
