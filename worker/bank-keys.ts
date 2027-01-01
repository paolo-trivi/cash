import { BankError, enableBanking, type Credentials } from './enable-banking';
import type { Env } from './env';

/**
 * Ognuno collega le proprie banche con la propria app di Enable Banking: le
 * condizioni d'uso gratuite valgono solo per i conti di chi l'ha registrata.
 * Le chiavi stanno nel database, cifrate con un segreto del Worker.
 */
const workerApp = (env: Env): Credentials | undefined => {
  const appId = env.EB_APP_ID?.trim();
  const privateKey = env.EB_PRIVATE_KEY?.trim();
  return appId && privateKey ? { appId, privateKey } : undefined;
};

export const canStoreKeys = (env: Env): boolean =>
  (env.EB_KEYS_SECRET?.trim().length ?? 0) >= 32;

const encoder = new TextEncoder();
const toBase64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));
const fromBase64 = (text: string) =>
  Uint8Array.from(atob(text), (char) => char.charCodeAt(0));

async function cipher(env: Env, memberId: string, appId: string) {
  if (!canStoreKeys(env))
    throw new BankError(
      'Manca il segreto EB_KEYS_SECRET, che protegge le chiavi salvate in Cash.',
    );
  const source = await crypto.subtle.importKey(
    'raw',
    encoder.encode(env.EB_KEYS_SECRET!.trim()),
    'HKDF',
    false,
    ['deriveKey'],
  );
  const key = await crypto.subtle.deriveKey(
    {
      name: 'HKDF',
      hash: 'SHA-256',
      salt: new Uint8Array(),
      info: encoder.encode('cash: chiavi di Enable Banking'),
    },
    source,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
  // Una riga copiata su un'altra persona o un'altra app non si decifra.
  const additionalData = encoder.encode(JSON.stringify([memberId, appId]));
  return { key, additionalData };
}

async function ownApp(
  env: Env,
  memberId: string,
): Promise<Credentials | undefined> {
  const row = await env.DB.prepare(
    `SELECT app_id AS appId, private_key AS privateKey FROM bank_apps
      WHERE member_id = ?`,
  )
    .bind(memberId)
    .first<Credentials>();
  if (!row) return undefined;
  const { key, additionalData } = await cipher(env, memberId, row.appId);
  const [iv, data] = row.privateKey.split('.').map(fromBase64);
  try {
    const plain = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: iv!, additionalData },
      key,
      data!,
    );
    return { appId: row.appId, privateKey: new TextDecoder().decode(plain) };
  } catch {
    throw new BankError(
      'La chiave di Enable Banking salvata non si legge più: caricala di nuovo.',
    );
  }
}

/** Le chiavi con cui è stato aperto un collegamento. */
export async function keysFor(
  env: Env,
  memberId: string,
  own: boolean,
): Promise<Credentials> {
  const found = own ? await ownApp(env, memberId) : workerApp(env);
  if (!found) throw new BankError('Mancano le chiavi di Enable Banking.');
  return found;
}

/**
 * Le chiavi che una persona può usare per un nuovo consenso: le sue o, se
 * nessun altro le usa già, quelle nei segreti del Worker.
 */
export async function appOf(
  env: Env,
  memberId: string,
): Promise<'own' | 'worker' | null> {
  const row = (await env.DB.prepare(
    `SELECT EXISTS (SELECT 1 FROM bank_apps WHERE member_id = ?1) AS own,
      EXISTS (SELECT 1 FROM bank_logins
        WHERE own_app = 0 AND member_id <> ?1) AS taken`,
  )
    .bind(memberId)
    .first<{ own: number; taken: number }>())!;
  if (row.own) return 'own';
  return workerApp(env) && !row.taken ? 'worker' : null;
}

/** Salva la chiave solo se Enable Banking la riconosce. */
export async function saveApp(
  env: Env,
  memberId: string,
  credentials: Credentials,
  redirectUrl: string,
): Promise<void> {
  const { key, additionalData } = await cipher(
    env,
    memberId,
    credentials.appId,
  );
  const app = await (await enableBanking(credentials)).application();
  if (app.environment !== 'PRODUCTION')
    throw new BankError(
      'L’app di Enable Banking è di prova: registrane una «Production».',
    );
  if (!app.redirect_urls.includes(redirectUrl))
    throw new BankError(
      `Nell’app di Enable Banking aggiungi il redirect ${redirectUrl}`,
    );
  if (!app.active)
    throw new BankError(
      'L’app di Enable Banking non è ancora attiva: usa «Activate by linking accounts».',
    );
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData },
    key,
    encoder.encode(credentials.privateKey),
  );
  await env.DB.prepare(
    `INSERT INTO bank_apps (member_id, app_id, private_key) VALUES (?, ?, ?)
      ON CONFLICT (member_id) DO UPDATE SET app_id = excluded.app_id,
        private_key = excluded.private_key, created_at = datetime('now')`,
  )
    .bind(
      memberId,
      credentials.appId,
      `${toBase64(iv)}.${toBase64(new Uint8Array(data))}`,
    )
    .run();
}
