// Serve solo alle notifiche: non conserva pagine né dati sul dispositivo.
self.addEventListener('install', () => self.skipWaiting());

self.addEventListener('push', (event) => {
  // Un messaggio vuoto o rotto deve mostrare comunque qualcosa: a chi riceve
  // notifiche senza mostrarle il browser può togliere il permesso.
  let notification = {};
  try {
    notification = event.data.json().notification ?? {};
  } catch {
    // Resta l'avviso generico qui sotto.
  }
  const { title = 'Cash', navigate = '/', ...options } = notification;
  event.waitUntil(
    self.registration.showNotification(title, {
      body: 'Apri Cash per i dettagli.',
      ...options,
      icon: '/icon-192.png',
      data: { navigate },
    }),
  );
});

/** La pagina da aprire: sempre dentro Cash, qualunque cosa dica il messaggio. */
function target(navigate) {
  const home = new URL('/', self.location.origin);
  try {
    const asked = new URL(navigate ?? '/', home);
    return asked.origin === home.origin ? asked : home;
  } catch {
    return home;
  }
}

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = target(event.notification.data?.navigate);
  const open = async () => {
    const [page] = await self.clients.matchAll({
      type: 'window',
      includeUncontrolled: true,
    });
    if (!page) return self.clients.openWindow(url.href);
    await page.focus();
    page.postMessage({ navigate: url.pathname });
  };
  event.waitUntil(open());
});
