self.addEventListener("push", e => {
  let p = {};
  try { p = e.data.json(); } catch {}
  const d = p.data || p.notification || p;
  e.waitUntil(self.registration.showNotification(d.title || "Gozzo", {
    body: d.body || "",
    icon: "../assets/android-chrome-192x192.png",
    vibrate: [300, 150, 300, 150, 300],
    requireInteraction: true,
    tag: "gozzo-order"
  }));
});
self.addEventListener("notificationclick", e => {
  e.notification.close();
  e.waitUntil(clients.matchAll({ type: "window" }).then(l => l[0] ? l[0].focus() : clients.openWindow("./")));
});
