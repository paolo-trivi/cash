import type { Env } from './env';

/**
 * La policy di Cloudflare Access con i soli familiari ammessi da Cash. Chi la
 * amministra entra con un'altra policy, che Cash non conosce e non tocca: un
 * errore qui non può chiudere fuori il proprietario.
 */
type Rule = { email?: { email?: string } };
type Policy = { include: Rule[] } & Record<string, unknown>;

export class AccessPolicyError extends Error {}

/** Access non accetta una policy vuota: un indirizzo che non può esistere. */
const NOBODY = 'nessuno@cash.example';
/** Campi che Cloudflare aggiunge in lettura e non vanno rispediti. */
const READ_ONLY = new Set([
  'id',
  'uid',
  'created_at',
  'updated_at',
  'reusable',
  'app_count',
  'precedence',
]);

const config = (env: Env) => {
  const account = env.ACCESS_ACCOUNT_ID?.trim();
  const policy = env.ACCESS_POLICY_ID?.trim();
  const token = env.ACCESS_API_TOKEN?.trim();
  return account && policy && token ? { account, policy, token } : undefined;
};
export const managesAccess = (env: Env): boolean => Boolean(config(env));

/** Solo questi indirizzi possono far entrare altre persone o toglierle. */
export const isAdmin = (env: Env, email: string | null): boolean =>
  email !== null &&
  (env.ACCESS_ADMINS ?? '')
    .split(',')
    .map((item) => item.trim().toLowerCase())
    .includes(email.toLowerCase());

async function call(env: Env, body?: unknown): Promise<Policy> {
  const { account, policy, token } = config(env)!;
  let detail = 'nessuna risposta';
  try {
    const response = await fetch(
      `https://api.cloudflare.com/client/v4/accounts/${account}/access/policies/${policy}`,
      {
        method: body ? 'PUT' : 'GET',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        ...(body ? { body: JSON.stringify(body) } : {}),
        signal: AbortSignal.timeout(15_000),
      },
    );
    const json = (await response.json().catch(() => null)) as {
      success?: boolean;
      result?: Policy;
    } | null;
    if (response.ok && json?.success && Array.isArray(json.result?.include))
      return json.result;
    detail = `risposta ${response.status}`;
  } catch {
    // Rete o tempo scaduto.
  }
  // Mai la risposta intera: contiene gli indirizzi della famiglia.
  console.error(`Policy di Access: ${detail}.`);
  throw new AccessPolicyError(
    `Cloudflare non ha aggiornato gli accessi (${detail}). Riprova.`,
  );
}

const addresses = (policy: Policy): string[] => {
  const list = policy.include.map((rule) => rule.email?.email?.toLowerCase());
  // Una regola più larga, come un intero dominio, renderebbe inutile l'elenco.
  if (list.some((email) => !email))
    throw new AccessPolicyError(
      'La policy di Access di Cash deve contenere solo indirizzi email.',
    );
  return (list as string[]).filter((email) => email !== NOBODY);
};

export const allowedEmails = async (env: Env): Promise<string[]> =>
  addresses(await call(env));

/** Aggiunge o toglie un indirizzo, lasciando com'è tutto il resto. */
export async function setAllowed(
  env: Env,
  email: string,
  allowed: boolean,
): Promise<void> {
  const policy = await call(env);
  const before = addresses(policy);
  if (before.includes(email) === allowed) return;
  const next = allowed
    ? [...before, email]
    : before.filter((item) => item !== email);
  const kept = Object.fromEntries(
    Object.entries(policy).filter(([key]) => !READ_ONLY.has(key)),
  );
  const saved = await call(env, {
    ...kept,
    include: (next.length ? next : [NOBODY]).map((item) => ({
      email: { email: item },
    })),
  });
  if (addresses(saved).includes(email) !== allowed)
    throw new AccessPolicyError(
      'Cloudflare non conferma la modifica. Riprova.',
    );
}
