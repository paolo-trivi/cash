import type {
  Bootstrap,
  PushDeviceInput,
  PushPrefs,
  Transaction,
} from '../src/domain/model';
import { notices, type Notice } from '../src/domain/notices';
import { budgetProgress, countedTransactions } from '../src/domain/summary';
import { romeDate } from './automation';
import {
  sendPush,
  serverKeys,
  type PushMessage,
  type PushResult,
  type Subscription,
} from './web-push';

/** Deve coincidere con quello in wrangler.jsonc: gli altri leggono le banche. */
export const NOTIFY_CRON = '0 * * * *';
/** Oltre, nessun avviso può tornare: le chiavi contengono la data o il mese. */
const SENT_DAYS = 400;

type Device = Subscription &
  Omit<PushPrefs, 'dueDays'> & {
    id: string;
    memberId: string;
    origin: string;
    /** JSON. */
    dueDays: string;
  };
const DEVICE = `SELECT d.id, d.member_id AS memberId, d.endpoint, d.p256dh,
    d.auth, d.origin, d.due, d.increase, d.budget, d.bank, d.amounts,
    d.due_days AS dueDays, d.hour
  FROM push_devices d`;

const prefsOf = (row: Device): PushPrefs => ({
  due: Boolean(row.due),
  increase: Boolean(row.increase),
  budget: Boolean(row.budget),
  bank: Boolean(row.bank),
  amounts: Boolean(row.amounts),
  dueDays: JSON.parse(row.dueDays) as PushPrefs['dueDays'],
  hour: row.hour,
});

const deviceOf = (db: D1Database, memberId: string, endpoint: string) =>
  db
    .prepare(`${DEVICE} WHERE d.member_id = ? AND d.endpoint = ?`)
    .bind(memberId, endpoint)
    .first<Device>();

/** La chiave pubblica di Cash e le scelte del dispositivo, se riceve avvisi. */
export async function pushState(
  db: D1Database,
  memberId: string,
  endpoint: string | null,
) {
  const device = endpoint ? await deviceOf(db, memberId, endpoint) : null;
  return {
    publicKey: (await serverKeys(db)).publicKey,
    prefs: device ? prefsOf(device) : null,
  };
}

/** Attiva il dispositivo o ne cambia le scelte. */
export async function saveDevice(
  db: D1Database,
  memberId: string,
  origin: string,
  { endpoint, p256dh, auth, prefs }: PushDeviceInput,
): Promise<void> {
  await db
    .prepare(
      `INSERT INTO push_devices (id, member_id, endpoint, p256dh, auth, origin,
          due, increase, budget, bank, amounts, due_days, hour)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        -- Lo stesso telefono può passare a un'altra persona.
        ON CONFLICT (endpoint) DO UPDATE SET member_id = excluded.member_id,
          p256dh = excluded.p256dh, auth = excluded.auth,
          origin = excluded.origin, due = excluded.due,
          increase = excluded.increase, budget = excluded.budget,
          bank = excluded.bank, amounts = excluded.amounts,
          due_days = excluded.due_days, hour = excluded.hour`,
    )
    .bind(
      crypto.randomUUID(),
      memberId,
      endpoint,
      p256dh,
      auth,
      origin,
      ...[
        prefs.due,
        prefs.increase,
        prefs.budget,
        prefs.bank,
        prefs.amounts,
      ].map(Number),
      JSON.stringify(prefs.dueDays),
      prefs.hour,
    )
    .run();
}

export const removeDevice = (
  db: D1Database,
  memberId: string,
  endpoint: string,
) =>
  db
    .prepare('DELETE FROM push_devices WHERE member_id = ? AND endpoint = ?')
    .bind(memberId, endpoint)
    .run();

/** Invia, e dimentica il dispositivo che non riceve più. */
async function deliver(
  db: D1Database,
  keys: Awaited<ReturnType<typeof serverKeys>>,
  device: Device,
  { path, ...message }: Omit<PushMessage, 'navigate'> & { path: string },
): Promise<PushResult> {
  const result = await sendPush(keys, device, device.origin, {
    ...message,
    navigate: device.origin + path,
  });
  if (result === 'gone')
    await db
      .prepare('DELETE FROM push_devices WHERE id = ?')
      .bind(device.id)
      .run();
  return result;
}

export async function sendTest(
  db: D1Database,
  memberId: string,
  endpoint: string,
): Promise<PushResult> {
  const device = await deviceOf(db, memberId, endpoint);
  if (!device) return 'gone';
  return deliver(db, await serverKeys(db), device, {
    title: 'I promemoria funzionano',
    body: 'Cash ti scrive qui quando c’è qualcosa da sapere.',
    tag: 'prova',
    path: '/notifiche',
  });
}

const romeHour = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Europe/Rome',
  hour: '2-digit',
  hourCycle: 'h23',
});

/**
 * Ogni ora: gli avvisi del giorno ai dispositivi che li vogliono a quest'ora.
 * Gli altri dati si leggono solo se ce n'è almeno uno.
 */
export async function notifyHour(
  db: D1Database,
  readState: () => Promise<State>,
  now: Date,
): Promise<void> {
  const hour = Number(romeHour.format(now));
  const waiting = await db
    .prepare('SELECT 1 FROM push_devices WHERE hour = ? LIMIT 1')
    .bind(hour)
    .first();
  if (waiting) await notifyAll(db, await readState(), romeDate(now), hour);
}

type State = Pick<
  Bootstrap,
  'accounts' | 'automation' | 'budgets' | 'categories' | 'recurring'
>;
/** A ogni dispositivo solo gli avvisi che non ha già avuto. */
async function notifyAll(
  db: D1Database,
  state: State,
  today: string,
  hour: number,
): Promise<void> {
  const month = today.slice(0, 7);
  const [devices, sent, spent] = (await db.batch([
    // Chi è stato tolto da Cash non deve più ricevere nulla.
    db
      .prepare(
        `${DEVICE} JOIN members m ON m.id = d.member_id
          WHERE m.blocked = 0 AND d.hour = ? ORDER BY d.created_at, d.id`,
      )
      .bind(hour),
    db.prepare('SELECT device_id AS deviceId, notice FROM push_sent'),
    db
      .prepare(
        `SELECT date, amount, category_id AS categoryId, excluded,
            exceptional, transfer_id AS transferId
          FROM transactions WHERE date BETWEEN ?1 || '-01' AND ?1 || '-31'
            -- I budget sono della famiglia, non dei figli.
            AND account_id NOT IN (SELECT a.id FROM accounts a
              JOIN members m ON m.id = a.owner_id WHERE m.child = 1)`,
      )
      .bind(month),
  ])) as unknown as [
    D1Result<Device>,
    D1Result<{ deviceId: string; notice: string }>,
    D1Result<Transaction>,
  ];
  if (!devices.results.length) return;

  const data = {
    recurring: state.recurring,
    accounts: state.accounts,
    connections: state.automation.connections,
    budgets: budgetProgress(
      state.budgets,
      countedTransactions(spent.results, state.categories),
      state.categories,
      month,
    ),
  };
  const keys = await serverKeys(db);
  const notify = async (device: Device) => {
    const known = new Set(
      sent.results
        .filter((row) => row.deviceId === device.id)
        .map((row) => row.notice),
    );
    const list = notices(data, device.memberId, prefsOf(device), known, today);
    for (const notice of list) {
      const result = await deliver(db, keys, device, messageOf(notice, today));
      if (result === 'gone') return;
      // Se non è partita, si riprova domani.
      if (result === 'sent')
        await db
          .prepare(
            `INSERT INTO push_sent (device_id, notice)
              SELECT ?, value FROM json_each(?) WHERE true
              ON CONFLICT DO NOTHING`,
          )
          .bind(device.id, JSON.stringify(notice.keys))
          .run();
    }
  };
  for (const result of await Promise.allSettled(devices.results.map(notify)))
    if (result.status === 'rejected') console.error(result.reason);
  await db
    .prepare("DELETE FROM push_sent WHERE sent_at < datetime('now', ?)")
    .bind(`-${SENT_DAYS} days`)
    .run();
}

const messageOf = ({ kind, title, body, path }: Notice, today: string) => ({
  title,
  body,
  path,
  tag: `${kind}-${today}`,
});
