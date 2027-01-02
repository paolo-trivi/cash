/** Quanto aspettare una risposta prima di arrendersi, in millisecondi. */
export function timeoutFor(method: string, path: string): number {
  const route = path.split('?')[0]!;
  // Fino a quattro pagine della banca, ognuna con il suo tempo massimo.
  if (/^\/bank\/(sync|history)\b/.test(route)) return 300_000;
  if (route.startsWith('/imports')) return 180_000;
  if (route.startsWith('/bank/')) return 120_000;
  if (/^\/(receipts|tax-returns)\/scan\b/.test(route)) return 90_000;
  return method === 'GET' ? 30_000 : 60_000;
}

/** Cosa dire quando la richiesta non parte nemmeno. */
export const OFFLINE_MESSAGE = 'Connessione assente. Riprova.';

/**
 * Cosa dire quando la risposta non arriva o arriva a metà. Dopo una scrittura
 * non si sa se Cash ha salvato: «Riprova» da solo inviterebbe a farlo due volte.
 */
export const lateMessage = (method: string, cut = false): string =>
  method === 'GET'
    ? cut
      ? 'La risposta di Cash non è arrivata intera. Riprova.'
      : 'Cash non risponde. Riprova.'
    : `Cash non ha risposto ${cut ? 'per intero' : 'in tempo'}: la modifica potrebbe essere già salvata. Controlla prima di riprovare.`;
