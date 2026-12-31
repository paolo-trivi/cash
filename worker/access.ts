import {
  createRemoteJWKSet,
  jwtVerify,
  type JWTPayload,
  type JWTVerifyGetKey,
} from 'jose';
import type { Env } from './env';

// Le chiavi pubbliche restano in memoria per tutta la vita dell'isolate; jose
// le riscarica quando scadono o quando compare una chiave nuova (rotazione).
const keySets = new Map<string, JWTVerifyGetKey>();

function keysFor(issuer: string): JWTVerifyGetKey {
  let keys = keySets.get(issuer);
  if (!keys)
    keySets.set(
      issuer,
      (keys = createRemoteJWKSet(new URL(`${issuer}/cdn-cgi/access/certs`))),
    );
  return keys;
}

/** «famiglia.cloudflareaccess.com», con o senza https:// e barra finale. */
function issuerFor(teamDomain: string | undefined): string | undefined {
  const host = teamDomain
    ?.trim()
    .replace(/^https:\/\//, '')
    .replace(/\/$/, '');
  return host && /^[a-z0-9-]+(\.[a-z0-9-]+)+$/i.test(host)
    ? `https://${host.toLowerCase()}`
    : undefined;
}

function accessToken(request: Request): string | undefined {
  const header = request.headers.get('Cf-Access-Jwt-Assertion');
  if (header !== null) return header;
  return request.headers
    .get('Cookie')
    ?.split(';')
    .map((part) => part.trim())
    .find((part) => part.startsWith('CF_Authorization='))
    ?.slice('CF_Authorization='.length);
}

/**
 * Il contenuto del token di Cloudflare Access, solo dopo averne verificato
 * firma, emittente, destinatario e scadenza. Senza configurazione nega sempre.
 */
async function verifiedClaims(
  request: Request,
  env: Env,
  requiredClaim: 'email' | 'common_name',
): Promise<JWTPayload | undefined> {
  const issuer = issuerFor(env.CF_ACCESS_TEAM_DOMAIN);
  const audience = env.CF_ACCESS_AUD?.trim();
  const token = accessToken(request);
  if (!issuer || !audience) {
    console.error('CF_ACCESS_TEAM_DOMAIN o CF_ACCESS_AUD non configurati.');
    return undefined;
  }
  if (!token) return undefined;
  try {
    const { payload } = await jwtVerify(token, keysFor(issuer), {
      algorithms: ['RS256'],
      issuer,
      audience,
      requiredClaims: ['exp', requiredClaim],
    });
    return payload;
  } catch (cause) {
    console.warn(
      'Token di Access rifiutato:',
      cause instanceof Error ? cause.name : 'errore',
    );
    return undefined;
  }
}

/** L'email di una persona ammessa da Access. */
export async function verifiedEmail(
  request: Request,
  env: Env,
): Promise<string | undefined> {
  const email = (await verifiedClaims(request, env, 'email'))?.email;
  return typeof email === 'string' && email.includes('@')
    ? email.toLowerCase()
    : undefined;
}

/** Un token di servizio di Access: nessuna persona, quindi nessuna email. */
export async function isVerifiedService(
  request: Request,
  env: Env,
): Promise<boolean> {
  const claims = await verifiedClaims(request, env, 'common_name');
  return Boolean(claims?.common_name) && claims?.email === undefined;
}
