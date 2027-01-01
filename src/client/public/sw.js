// Serve solo alle notifiche: non conserva pagine né dati sul dispositivo.
self.addEventListener('install', () => self.skipWaiting());

self.addEventListener('push', (event) => {
  const { title, navigate, ...options } = event.data.json().notification;
  event.waitUntil(
    self.registration.showNotification(title, {
      ...options,
      icon: '/icon-192.png',
      data: { navigate },
    }),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const { navigate } = event.notification.data;
  const open = async () => {
    const [page] = await self.clients.matchAll({
      type: 'window',
      includeUncontrolled: true,
    });
    if (!page) return self.clients.openWindow(navigate);
    await page.focus();
    page.postMessage({ navigate: new URL(navigate).pathname });
  };
  event.waitUntil(open());
});
