import { importPKCS8, SignJWT } from 'jose';
import type { Env } from './env';

const API = 'https://api.enablebanking.com';

export class BankError extends Error {
  constructor(
    message: string,
    readonly code = '',
  ) {
    super(message);
  }
}

interface Money {
  currency: string;
  amount: string;
}
export interface BankTransaction {
  entry_reference?: string | null;
  transaction_amount: Money;
  credit_debit_indicator: 'CRDT' | 'DBIT';
  status: string;
  booking_date?: string | null;
  value_date?: string | null;
  transaction_date?: string | null;
  creditor?: { name?: string | null } | null;
  debtor?: { name?: string | null } | null;
  bank_transaction_code?: { description?: string | null } | null;
  remittance_information?: string[] | null;
}
export interface BankAccountResource {
  uid?: string | null;
  identification_hash: string;
  name?: string | null;
  details?: string | null;
  product?: string | null;
  cash_account_type?: string | null;
  currency?: string | null;
}
interface Balance {
  balance_amount: Money;
  balance_type: string;
  reference_date?: string | null;
}
interface Aspsp {
  name: string;
  country: string;
  maximum_consent_validity?: number | null;
}

/** La chiave incollata in un segreto può avere gli a capo scritti come «\n». */
const pem = (value: string) => {
  const text = value.trim().replace(/\\n/g, '\n');
  if (!text.includes('-----BEGIN PRIVATE KEY-----'))
    throw new BankError(
      'EB_PRIVATE_KEY non è una chiave privata PEM: incolla tutto il file .pem scaricato da Enable Banking.',
    );
  return text;
};

const friendly = (status: number, code: string) => {
  if (status === 429)
    return 'La banca ha raggiunto il limite di letture per oggi. Cash riprova domani.';
  if (/SESSION|CONSENT/.test(code))
    return 'L’autorizzazione della banca è scaduta o revocata: rinnovala.';
  if (status === 401 || status === 403)
    return 'Enable Banking non accetta le chiavi di Cash: controlla EB_APP_ID, EB_PRIVATE_KEY e che l’app sia attiva.';
  return `La banca non ha risposto correttamente${code ? ` (${code})` : ''}. Riprova più tardi.`;
};

export const bankReady = (env: Env): boolean =>
  Boolean(env.EB_APP_ID?.trim() && env.EB_PRIVATE_KEY?.trim());

/** Client di sola lettura: non espone alcuna chiamata di pagamento. */
export async function enableBanking(env: Env) {
  if (!bankReady(env))
    throw new BankError(
      'Mancano le chiavi di Enable Banking: imposta EB_APP_ID e EB_PRIVATE_KEY.',
    );
  let token: string;
  try {
    token = await new SignJWT()
      .setProtectedHeader({
        typ: 'JWT',
        alg: 'RS256',
        kid: env.EB_APP_ID!.trim(),
      })
      .setIssuer('enablebanking.com')
      .setAudience('api.enablebanking.com')
      .setIssuedAt()
      .setExpirationTime('10m')
      .sign(await importPKCS8(pem(env.EB_PRIVATE_KEY!), 'RS256'));
  } catch (cause) {
    if (cause instanceof BankError) throw cause;
    throw new BankError('EB_PRIVATE_KEY non è leggibile: incollala di nuovo.');
  }

  async function call<T>(
    method: 'GET' | 'POST' | 'DELETE',
    path: string,
    body?: unknown,
  ): Promise<T> {
    let response: Response;
    try {
      response = await fetch(`${API}${path}`, {
        method,
        headers: {
          Authorization: `Bearer ${token}`,
          ...(body ? { 'Content-Type': 'application/json' } : {}),
        },
        ...(body ? { body: JSON.stringify(body) } : {}),
        signal: AbortSignal.timeout(60_000),
      });
    } catch {
      throw new BankError('Enable Banking non risponde. Riprova più tardi.');
    }
    const data: unknown = await response.json().catch(() => undefined);
    if (response.ok) return data as T;
    const raw = (data as { error?: unknown } | undefined)?.error;
    const code = typeof raw === 'string' ? raw.slice(0, 60) : '';
    // Solo stato e codice: il corpo può contenere dati del conto.
    console.error('Enable Banking', method, response.status, code);
    throw new BankError(friendly(response.status, code), code);
  }

  return {
    async bank(name: string): Promise<Aspsp> {
      const { aspsps } = await call<{ aspsps: Aspsp[] }>(
        'GET',
        '/aspsps?country=IT&psu_type=personal&service=AIS',
      );
      const key = (text: string) => text.toLowerCase().replace(/[^a-z]/g, '');
      const found =
        aspsps.find((item) => key(item.name) === key(name)) ??
        aspsps.find((item) => key(item.name).startsWith(key(name)));
      if (!found)
        throw new BankError(`${name} non è fra le banche di Enable Banking.`);
      return found;
    },
    authorize: (input: {
      aspsp: Aspsp;
      validUntil: string;
      state: string;
      redirectUrl: string;
    }) =>
      call<{ url: string }>('POST', '/auth', {
        access: {
          valid_until: input.validUntil,
          balances: true,
          transactions: true,
          // Lo storico è già in Cash: evita una seconda conferma alla banca.
          transactions_extended_history: false,
        },
        aspsp: { name: input.aspsp.name, country: input.aspsp.country },
        state: input.state,
        redirect_url: input.redirectUrl,
        psu_type: 'personal',
        language: 'it',
      }),
    session: (code: string) =>
      call<{
        session_id: string;
        accounts: BankAccountResource[];
        access?: { valid_until?: string };
      }>('POST', '/sessions', { code }),
    closeSession: (id: string) =>
      call('DELETE', `/sessions/${encodeURIComponent(id)}`),
    async balance(uid: string): Promise<Balance | undefined> {
      const { balances } = await call<{ balances: Balance[] }>(
        'GET',
        `/accounts/${encodeURIComponent(uid)}/balances`,
      );
      // Prima il saldo contabile, poi quello disponibile.
      for (const type of ['CLBD', 'ITBD', 'CLAV', 'ITAV']) {
        const found = balances.find((item) => item.balance_type === type);
        if (found?.balance_amount.currency === 'EUR') return found;
      }
      return undefined;
    },
    async transactions(uid: string, from: string): Promise<BankTransaction[]> {
      const all: BankTransaction[] = [];
      let key: string | undefined;
      for (let page = 0; page < 40; page += 1) {
        const query = new URLSearchParams({ date_from: from });
        if (key) query.set('continuation_key', key);
        const data = await call<{
          transactions: BankTransaction[];
          continuation_key?: string | null;
        }>('GET', `/accounts/${encodeURIComponent(uid)}/transactions?${query}`);
        all.push(...data.transactions);
        if (!data.continuation_key) return all;
        key = data.continuation_key;
      }
      throw new BankError('Troppi movimenti in una sola lettura.');
    },
  };
}
export type EnableBanking = Awaited<ReturnType<typeof enableBanking>>;
