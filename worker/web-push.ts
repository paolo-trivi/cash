import { SignJWT, type JWK } from 'jose';

/** Ciò che il browser dà a Cash quando si attivano le notifiche. */
export interface Subscription {
  endpoint: string;
  p256dh: string;
  auth: string;
}
export interface PushMessage {
  title: string;
  body: string;
  /** Indirizzo completo da aprire. */
  navigate: string;
  /** Una notifica con la stessa etichetta sostituisce la precedente. */
  tag: string;
}
/** `gone`: il dispositivo non riceve più, per esempio perché l'app è stata tolta. */
export type PushResult = 'sent' | 'gone' | 'failed';

const encoder = new TextEncoder();
export const toBase64Url = (bytes: Uint8Array) =>
  btoa(String.fromCharCode(...bytes))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replaceAll('=', '');
export const fromBase64Url = (text: string) =>
  Uint8Array.from(
    atob(text.replaceAll('-', '+').replaceAll('_', '/')),
    (char) => char.charCodeAt(0),
  );
const concat = (...parts: Uint8Array[]) =>
  Uint8Array.from(parts.flatMap((part) => [...part]));

const CURVE = { name: 'ECDH', namedCurve: 'P-256' };
const newPair = () =>
  crypto.subtle.generateKey(CURVE, true, [
    'deriveBits',
  ]) as Promise<CryptoKeyPair>;

async function hkdf(
  secret: Uint8Array,
  salt: Uint8Array,
  info: Uint8Array,
  bytes: number,
): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey('raw', secret, 'HKDF', false, [
    'deriveBits',
  ]);
  return new Uint8Array(
    await crypto.subtle.deriveBits(
      { name: 'HKDF', hash: 'SHA-256', salt, info },
      key,
      bytes * 8,
    ),
  );
}

/**
 * Cifra il messaggio per un solo dispositivo (RFC 8291): il servizio che lo
 * consegna non lo può leggere. Chiavi e sale si passano solo nei test.
 */
export async function encrypt(
  text: string,
  { p256dh, auth }: Pick<Subscription, 'p256dh' | 'auth'>,
  salt = crypto.getRandomValues(new Uint8Array(16)),
  pair?: CryptoKeyPair,
): Promise<Uint8Array> {
  const own = pair ?? (await newPair());
  const theirs = fromBase64Url(p256dh);
  const ours = new Uint8Array(
    (await crypto.subtle.exportKey('raw', own.publicKey)) as ArrayBuffer,
  );
  const shared = await crypto.subtle.deriveBits(
    {
      name: 'ECDH',
      public: await crypto.subtle.importKey('raw', theirs, CURVE, false, []),
      // I tipi di Cloudflare chiamano questo campo `$public`.
    } as unknown as SubtleCryptoDeriveKeyAlgorithm,
    own.privateKey,
    256,
  );
  const secret = await hkdf(
    new Uint8Array(shared),
    fromBase64Url(auth),
    concat(encoder.encode('WebPush: info\0'), theirs, ours),
    32,
  );
  const info = (name: string) => encoder.encode(`Content-Encoding: ${name}\0`);
  const key = await crypto.subtle.importKey(
    'raw',
    await hkdf(secret, salt, info('aes128gcm'), 16),
    'AES-GCM',
    false,
    ['encrypt'],
  );
  const data = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: await hkdf(secret, salt, info('nonce'), 12) },
    key,
    // Il 2 finale segna l'ultimo blocco.
    concat(encoder.encode(text), Uint8Array.of(2)),
  );
  // Sale, dimensione del blocco (4096), lunghezza della chiave, chiave.
  return concat(
    salt,
    Uint8Array.of(0, 0, 16, 0, ours.length),
    ours,
    new Uint8Array(data),
  );
}

interface ServerKeys {
  publicKey: string;
  privateKey: JWK;
}
const KEYS = 'push_keys';

/**
 * Le chiavi con cui Cash si fa riconoscere dai servizi di notifica. Le crea da
 * solo la prima volta: chi lo installa non deve fare nulla.
 */
export async function serverKeys(db: D1Database): Promise<ServerKeys> {
  const read = () =>
    db
      .prepare('SELECT value FROM settings WHERE key = ?')
      .bind(KEYS)
      .first<string>('value');
  let saved = await read();
  if (!saved) {
    const pair = await newPair();
    const { kty, crv, x, y, d } = (await crypto.subtle.exportKey(
      'jwk',
      pair.privateKey,
    )) as JWK;
    const keys: ServerKeys = {
      publicKey: toBase64Url(
        new Uint8Array(
          (await crypto.subtle.exportKey('raw', pair.publicKey)) as ArrayBuffer,
        ),
      ),
      privateKey: { kty, crv, x, y, d } as JWK,
    };
    await db
      .prepare(
        'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT DO NOTHING',
      )
      .bind(KEYS, JSON.stringify(keys))
      .run();
    // Con due richieste insieme valgono le chiavi salvate per prime.
    saved = (await read())!;
  }
  return JSON.parse(saved) as ServerKeys;
}

/** `contact` è l'indirizzo di Cash: i servizi vogliono sapere chi scrive. */
export async function sendPush(
  keys: ServerKeys,
  subscription: Subscription,
  contact: string,
  message: PushMessage,
): Promise<PushResult> {
  const { host, origin } = new URL(subscription.endpoint);
  try {
    const token = await new SignJWT({ sub: contact })
      .setProtectedHeader({ alg: 'ES256', typ: 'JWT' })
      .setAudience(origin)
      .setExpirationTime('12h')
      .sign({ ...keys.privateKey, alg: 'ES256' });
    const response = await fetch(subscription.endpoint, {
      method: 'POST',
      redirect: 'manual',
      headers: {
        Authorization: `vapid t=${token}, k=${keys.publicKey}`,
        'Content-Encoding': 'aes128gcm',
        'Content-Type': 'application/octet-stream',
        // A telefono spento l'avviso aspetta un giorno.
        TTL: '86400',
        Urgency: 'normal',
      },
      // Questa forma la mostra iPhone da solo; altrove la legge sw.js.
      body: await encrypt(
        JSON.stringify({
          web_push: 8030,
          notification: { ...message, lang: 'it' },
        }),
        subscription,
      ),
      signal: AbortSignal.timeout(10_000),
    });
    if (response.ok) return 'sent';
    if (response.status === 404 || response.status === 410) return 'gone';
    // Mai l'indirizzo intero: basta quello per scrivere al dispositivo.
    console.error(
      'Notifica rifiutata:',
      host,
      response.status,
      (await response.text()).slice(0, 200),
    );
  } catch (cause) {
    console.error(
      'Notifica non inviata:',
      host,
      cause instanceof Error ? cause.name : 'errore',
    );
  }
  return 'failed';
}
