import type { BankAppDetails } from '../src/domain/bank-app';
import type { BankAppDraft } from '../src/domain/model';
import { BankError, enableBanking, type Credentials } from './enable-banking';
import { registerApp } from './enable-banking-panel';
import type { Env } from './env';

const RESTART = 'La registrazione non è più in corso: ricomincia da capo.';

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

/** Cifra una chiave; `appId` è vuoto finché l'app non è registrata. */
async function seal(
  env: Env,
  memberId: string,
  appId: string,
  privateKey: string,
): Promise<string> {
  const { key, additionalData } = await cipher(env, memberId, appId);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData },
    key,
    encoder.encode(privateKey),
  );
  return `${toBase64(iv)}.${toBase64(new Uint8Array(data))}`;
}

async function unseal(
  env: Env,
  memberId: string,
  appId: string,
  sealed: string,
): Promise<string> {
  const { key, additionalData } = await cipher(env, memberId, appId);
  const [iv, data] = sealed.split('.').map(fromBase64);
  try {
    const plain = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: iv!, additionalData },
      key,
      data!,
    );
    return new TextDecoder().decode(plain);
  } catch {
    throw new BankError(
      'La chiave di Enable Banking salvata non si legge più: caricala di nuovo.',
    );
  }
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
  const { appId, privateKey } = row;
  return { appId, privateKey: await unseal(env, memberId, appId, privateKey) };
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

/** L'app è adatta a Cash? Restituisce se è già attiva. */
async function inspectApp(
  credentials: Credentials,
  redirectUrl: string,
): Promise<boolean> {
  const app = await (await enableBanking(credentials)).application();
  if (app.environment !== 'PRODUCTION')
    throw new BankError(
      'L’app di Enable Banking è di prova: registrane una «Production».',
    );
  if (!app.redirect_urls.includes(redirectUrl))
    throw new BankError(
      `Nell’app di Enable Banking aggiungi il redirect ${redirectUrl}`,
    );
  return app.active;
}

/** Mette in uso la chiave e chiude l'eventuale registrazione in corso. */
async function storeApp(
  env: Env,
  memberId: string,
  { appId, privateKey }: Credentials,
): Promise<void> {
  const sealed = await seal(env, memberId, appId, privateKey);
  await env.DB.batch([
    // I consensi dati alla vecchia app non valgono per quella nuova.
    env.DB.prepare(
      `UPDATE bank_logins SET last_error = ?
        WHERE member_id = ? AND own_app = 1 AND EXISTS (
          SELECT 1 FROM bank_apps
            WHERE member_id = bank_logins.member_id AND app_id <> ?)`,
    ).bind('La chiave è cambiata: premi Rinnova.', memberId, appId),
    env.DB.prepare(
      `INSERT INTO bank_apps (member_id, app_id, private_key) VALUES (?, ?, ?)
        ON CONFLICT (member_id) DO UPDATE SET app_id = excluded.app_id,
          private_key = excluded.private_key, created_at = datetime('now')`,
    ).bind(memberId, appId, sealed),
    env.DB.prepare('DELETE FROM bank_app_drafts WHERE member_id = ?').bind(
      memberId,
    ),
  ]);
}

/** Salva una chiave già pronta, solo se Enable Banking la riconosce. */
export async function saveApp(
  env: Env,
  memberId: string,
  credentials: Credentials,
  redirectUrl: string,
): Promise<void> {
  // Senza il segreto non si potrebbe salvare: meglio dirlo subito.
  await cipher(env, memberId, credentials.appId);
  if (!(await inspectApp(credentials, redirectUrl)))
    throw new BankError(
      'L’app di Enable Banking non è ancora attiva: usa «Activate by linking accounts».',
    );
  await storeApp(env, memberId, credentials);
}

/** La registrazione in corso, senza la chiave privata. */
export const draftOf = (
  db: D1Database,
  memberId: string,
): Promise<BankAppDraft | null> =>
  db
    .prepare(
      `SELECT app_id AS appId, public_key AS publicKey FROM bank_app_drafts
        WHERE member_id = ?`,
    )
    .bind(memberId)
    .first<BankAppDraft>();

/** Conserva le chiavi create nel browser; se ce ne sono già, valgono quelle. */
export async function startDraft(
  env: Env,
  memberId: string,
  pair: { publicKey: string; privateKey: string },
): Promise<void> {
  await env.DB.prepare(
    `INSERT INTO bank_app_drafts (member_id, public_key, private_key)
      VALUES (?, ?, ?) ON CONFLICT DO NOTHING`,
  )
    .bind(
      memberId,
      pair.publicKey,
      await seal(env, memberId, '', pair.privateKey),
    )
    .run();
}

/** Registra l'app con il token del pannello e ne ricorda il codice. */
export async function registerDraft(
  env: Env,
  memberId: string,
  token: string,
  details: BankAppDetails,
): Promise<void> {
  const draft = await draftOf(env.DB, memberId);
  if (!draft) throw new BankError(RESTART);
  // Un secondo invio creerebbe un'altra app identica.
  if (draft.appId) return;
  const appId = await registerApp(token, details, draft.publicKey);
  await env.DB.prepare(
    'UPDATE bank_app_drafts SET app_id = ? WHERE member_id = ?',
  )
    .bind(appId, memberId)
    .run();
}

/**
 * Chiede a Enable Banking a che punto è l'app. Appena è attiva la mette in uso.
 * `appId` serve a chi l'ha registrata a mano.
 */
export async function checkDraft(
  env: Env,
  memberId: string,
  redirectUrl: string,
  appId?: string,
): Promise<boolean> {
  const row = await env.DB.prepare(
    `SELECT app_id AS appId, private_key AS privateKey FROM bank_app_drafts
      WHERE member_id = ?`,
  )
    .bind(memberId)
    .first<{ appId: string | null; privateKey: string }>();
  const id = appId ?? row?.appId;
  if (!row || !id) throw new BankError(RESTART);
  const credentials = {
    appId: id,
    privateKey: await unseal(env, memberId, '', row.privateKey),
  };
  const active = await inspectApp(credentials, redirectUrl);
  if (active) await storeApp(env, memberId, credentials);
  else
    await env.DB.prepare(
      'UPDATE bank_app_drafts SET app_id = ? WHERE member_id = ?',
    )
      .bind(id, memberId)
      .run();
  return active;
}
