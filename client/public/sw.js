/* global self, fetch, Response, URL */
// Only root navigations get a network-error document. No cache, write queue,
// API interception or reload on activation, even during an update.
self.addEventListener("install", (event) =>
  event.waitUntil(self.skipWaiting()),
);
self.addEventListener("activate", (event) =>
  event.waitUntil(self.clients.claim()),
);

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.mode !== "navigate" || request.method !== "GET") return;
  const url = new URL(request.url);
  if (
    url.origin !== self.location.origin ||
    !["/", "/index.html"].includes(url.pathname)
  )
    return;
  event.respondWith(
    fetch(request, { cache: "no-store" }).catch(
      () =>
        new Response(
          `<!doctype html><html lang="ar" dir="rtl"><head>
          <meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
          <meta name="color-scheme" content="dark"><title>OSCAR OS</title></head>
          <body><main><h1>تعذّر الاتصال</h1>
          <p>يحتاج OSCAR OS إلى الإنترنت. تحقّق من اتصالك ثم حاول مجددًا.</p>
          <a href="/">إعادة المحاولة</a></main></body></html>`,
          {
            status: 503,
            headers: {
              "Content-Type": "text/html; charset=utf-8",
              "Cache-Control": "no-store",
              "Content-Security-Policy":
                "default-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'",
            },
          },
        ),
    ),
  );
});

// The server sends only a signal. Never mirror payload text or URLs on screen.
self.addEventListener("push", (event) => {
  const test = event.data?.text() === "test";
  event.waitUntil(
    Promise.all([
      self.registration.showNotification("OSCAR OS", {
        body: test
          ? "هذا إشعار تجريبي."
          : "لديك تحديثات جديدة في مركز الإشعارات.",
        icon: "/icons/oscar-192.png",
        lang: "ar",
        dir: "rtl",
        tag: test ? "oscar-test" : "oscar-inbox",
      }),
      self.clients.matchAll({ type: "window" }).then((clients) => {
        for (const client of clients) client.postMessage("oscar-inbox-refresh");
      }),
    ]),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: "window" });
      const client = windows.find((c) => new URL(c.url).pathname === "/");
      if (client) {
        await client.focus();
        client.postMessage("oscar-inbox-open");
      } else await self.clients.openWindow("/#notifications");
    })(),
  );
});
