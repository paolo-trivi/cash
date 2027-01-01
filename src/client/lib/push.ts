import type { PushPrefs, PushState } from '@domain/model';
import { api } from './api';
import { navigate } from './router';

/**
 * `install`: su iPhone e iPad le notifiche arrivano solo a Cash aperto dalla
 * schermata Home.
 */
export type PushSupport = 'ready' | 'install' | 'unsupported';

export function pushSupport(): PushSupport {
  if (
    'serviceWorker' in navigator &&
    'PushManager' in window &&
    'Notification' in window
  )
    return 'ready';
  const apple =
    /iPhone|iPad|iPod/.test(navigator.userAgent) ||
    // iPad si presenta come un Mac, ma ha lo schermo tattile.
    (navigator.userAgent.includes('Mac') && navigator.maxTouchPoints > 1);
  const installed = matchMedia('(display-mode: standalone)').matches;
  return apple && !installed ? 'install' : 'unsupported';
}

const subscription = async () =>
  (await navigator.serviceWorker.getRegistration())?.pushManager
    .getSubscription()
    .then((found) => found ?? undefined);

export async function readPush(): Promise<PushState> {
  const current =
    Notification.permission === 'granted' ? await subscription() : undefined;
  return api<PushState>('POST', '/push/state', {
    endpoint: current?.endpoint ?? null,
  });
}

const save = (current: PushSubscription, prefs: PushPrefs) => {
  const { endpoint, keys } = current.toJSON();
  return api('PUT', '/push/device', {
    endpoint,
    p256dh: keys!.p256dh,
    auth: keys!.auth,
    prefs,
  });
};

/** Da chiamare subito al tocco: il telefono chiede il permesso solo così. */
export async function enablePush(
  publicKey: string,
  prefs: PushPrefs,
): Promise<void> {
  if ((await Notification.requestPermission()) !== 'granted')
    throw new Error('Il permesso per le notifiche non è stato dato.');
  await navigator.serviceWorker.register('/sw.js');
  const { pushManager } = await navigator.serviceWorker.ready;
  // Una iscrizione rimasta da prima può avere una chiave diversa.
  await (await pushManager.getSubscription())?.unsubscribe();
  const created = await pushManager.subscribe({
    userVisibleOnly: true,
    applicationServerKey: publicKey,
  });
  await save(created, prefs);
  await testPush();
}

const current = async () => {
  const found = await subscription();
  if (!found)
    throw new Error('Le notifiche non sono più attive: attivale di nuovo.');
  return found;
};
export const savePush = async (prefs: PushPrefs) =>
  save(await current(), prefs);
export const testPush = async () =>
  api('POST', '/push/test', { endpoint: (await current()).endpoint });

export async function disablePush(): Promise<void> {
  if (pushSupport() !== 'ready') return;
  const found = await subscription();
  if (!found) return;
  await api('POST', '/push/remove', { endpoint: found.endpoint });
  await found.unsubscribe();
}

/** Toccando una notifica con Cash già aperto, si passa alla sua sezione. */
export function followNotifications() {
  if (!('serviceWorker' in navigator)) return;
  navigator.serviceWorker.addEventListener('message', ({ data }) => {
    const to = (data as { navigate?: unknown } | null)?.navigate;
    if (typeof to === 'string') navigate(to);
  });
}
