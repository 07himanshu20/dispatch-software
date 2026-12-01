/* Service worker for the driver phone app. Its job is to make the page installable
   ("Add to Home Screen") and to show a plain message when the phone has no signal.
   Nothing is cached: job data must always be live. */
self.addEventListener('install', () => self.skipWaiting())
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()))
self.addEventListener('fetch', (event) => {
  if (event.request.mode !== 'navigate') return
  event.respondWith(
    fetch(event.request).catch(() => new Response(
      '<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><title>Meridian Driver</title>' +
      '<body style="font-family:system-ui;background:#0f1a33;color:#fff;display:grid;place-items:center;height:100vh;margin:0;text-align:center;padding:24px">' +
      '<div><h2>No connection</h2><p>Check your signal, then open the app again.</p></div></body>',
      { headers: { 'Content-Type': 'text/html; charset=utf-8' } },
    )),
  )
})
