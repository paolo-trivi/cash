import { importPKCS8, SignJWT } from 'jose';
import { z } from 'zod';
import { isIsoDate } from '../src/domain/dates';

const API = 'https://api.enablebanking.com';

export class BankError extends Error {
  constructor(
    message: string,
    readonly code = '',
    /** Chiave o autorizzazione non valide: inutile provare gli altri conti. */
    readonly stops = false,
  ) {
    super(message);
  }
}

/*
 * Ciò che la banca manda non è sotto il nostro controllo: si legge con uno
 * schema, campo per campo. Un testo malformato vale come assente; senza
 * importo o stato la riga non si può leggere, e chi la riceve la conta.
 */
const text = z.string().nullish().catch(null);
const day = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}/)
  .transform((value) => value.slice(0, 10))
  .refine(isIsoDate)
  .nullish()
  .catch(null);
const named = z.object({ name: text }).nullish().catch(null);
const ibanOf = z.object({ iban: text }).nullish().catch(null);
export const bankTransaction = z.object({
  entry_reference: text,
  transaction_amount: z.object({
    currency: z.string(),
    amount: z.union([z.string(), z.number()]).transform(String),
  }),
  /** `CRDT` entrata, `DBIT` uscita: ogni altro valore non dice il verso. */
  credit_debit_indicator: z.string().catch(''),
  status: z.string(),
  booking_date: day,
  value_date: day,
  transaction_date: day,
  creditor: named,
  debtor: named,
  creditor_account: ibanOf,
  debtor_account: ibanOf,
  bank_transaction_code: z.object({ description: text }).nullish().catch(null),
  remittance_information: z.array(z.string().catch('')).nullish().catch(null),
});
export type BankTransaction = z.infer<typeof bankTransaction>;
/** Una pagina di movimenti: le righe si leggono una per una, più avanti. */
const transactionPage = z.object({
  transactions: z.array(z.unknown()),
  continuation_key: z.string().nullish(),
});
type TransactionPage = z.infer<typeof transactionPage>;
export interface BankAccountResource {
  uid?: string | null;
  identification_hash: string;
  account_id?: { iban?: string | null } | null;
  /** Gli intestatari. */
  name?: string | null;
  details?: string | null;
  product?: string | null;
  cash_account_type?: string | null;
  currency?: string | null;
}
/** Un saldo: i campi in più restano, per sapere che cosa manda ogni banca. */
const bankBalance = z.looseObject({
  balance_amount: z.object({
    currency: z.string(),
    amount: z.union([z.string(), z.number()]).transform(String),
  }),
  balance_type: z.string(),
  reference_date: day,
});
type Balance = z.infer<typeof bankBalance>;
/** Un accesso appena aperto: senza questi due campi non si può usare. */
const bankSession = z.looseObject({
  session_id: z.string(),
  accounts: z.array(z.looseObject({ identification_hash: z.string() })),
});
export interface Credentials {
  appId: string;
  privateKey: string;
}
interface Aspsp {
  name: string;
  country: string;
  maximum_consent_validity?: number | null;
}

/**
 * Gli header che dicono alla banca che il titolare è davanti allo schermo. Una
 * lettura così non conta nel limite giornaliero di quelle automatiche.
 */
export type Presence = Record<string, string>;
const PRESENCE = {
  'Psu-Ip-Address': 'CF-Connecting-IP',
  'Psu-User-Agent': 'User-Agent',
  'Psu-Referer': 'Referer',
  'Psu-Accept': 'Accept',
  'Psu-Accept-Charset': 'Accept-Charset',
  'Psu-Accept-Encoding': 'Accept-Encoding',
  'Psu-Accept-language': 'Accept-Language',
};
export const presenceOf = (headers: Headers): Presence =>
  Object.fromEntries(
    Object.entries(PRESENCE).flatMap(([psu, name]) => {
      const value = headers.get(name);
      return value ? [[psu, value]] : [];
    }),
  );

/** La chiave incollata in un segreto può avere gli a capo scritti come «\n». */
const pem = (value: string) => {
  const text = value.trim().replace(/\\n/g, '\n');
  if (!text.includes('-----BEGIN PRIVATE KEY-----'))
    throw new BankError(
      'La chiave di Enable Banking non è una chiave privata PEM: serve tutto il file .pem scaricato dal loro pannello.',
    );
  return text;
};

/** Il codice di una lettura rifiutata perché ce ne sono già state troppe. */
export const RATE_LIMIT = 'RATE_LIMIT';

const friendly = (status: number, code: string) => {
  if (status === 429)
    return 'La banca ha raggiunto il limite di letture. I movimenti arrivano con una delle prossime.';
  if (/SESSION|CONSENT/.test(code))
    return 'L’autorizzazione della banca è scaduta o revocata: rinnovala.';
  if (status === 401 || status === 403)
    return 'Enable Banking non accetta la chiave: controlla il codice dell’app, il file .pem e che l’app sia attiva.';
  return `La banca non ha risposto correttamente${code ? ` (${code})` : ''}. Riprova più tardi.`;
};

/** Client di sola lettura: non espone alcuna chiamata di pagamento. */
export async function enableBanking(
  { appId, privateKey }: Credentials,
  presence: Presence = {},
) {
  let token: string;
  try {
    token = await new SignJWT()
      .setProtectedHeader({
        typ: 'JWT',
        alg: 'RS256',
        kid: appId,
      })
      .setIssuer('enablebanking.com')
      .setAudience('api.enablebanking.com')
      .setIssuedAt()
      .setExpirationTime('10m')
      .sign(await importPKCS8(pem(privateKey), 'RS256'));
  } catch (cause) {
    if (cause instanceof BankError) throw cause;
    throw new BankError(
      'La chiave di Enable Banking non è leggibile: caricala di nuovo.',
    );
  }

  async function call<T>(
    method: 'GET' | 'POST' | 'DELETE',
    path: string,
    body?: unknown,
    extra: Presence = {},
  ): Promise<T> {
    let response: Response;
    try {
      response = await fetch(`${API}${path}`, {
        method,
        headers: {
          Authorization: `Bearer ${token}`,
          ...(body ? { 'Content-Type': 'application/json' } : {}),
          ...extra,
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
    const code =
      response.status === 429
        ? RATE_LIMIT
        : typeof raw === 'string'
          ? raw.slice(0, 60)
          : '';
    // Solo stato e codice: il corpo può contenere dati del conto.
    console.error('Enable Banking', method, response.status, code);
    throw new BankError(
      friendly(response.status, code),
      code,
      response.status === 401 ||
        response.status === 403 ||
        /SESSION|CONSENT/.test(code),
    );
  }

  /** Saldi e movimenti: gli unici dati che la banca limita ogni giorno. */
  async function read<T>(path: string): Promise<T> {
    try {
      return await call<T>('GET', path, undefined, presence);
    } catch (cause) {
      // La banca vuole un header che il browser non ha mandato: o tutti o
      // nessuno, quindi da qui in poi si legge come di notte.
      if (
        !(cause instanceof BankError) ||
        cause.code !== 'PSU_HEADER_NOT_PROVIDED' ||
        !Object.keys(presence).length
      )
        throw cause;
      presence = {};
      return call<T>('GET', path);
    }
  }

  /** Una risposta senza i campi che servono non si può usare. */
  function shaped<T>(schema: z.ZodType<T>, data: unknown): T {
    const parsed = schema.safeParse(data);
    if (parsed.success) return parsed.data;
    // Solo dove non torna, mai i valori: possono essere dati del conto.
    console.error(
      'Enable Banking',
      'forma',
      parsed.error.issues.map((issue) => issue.path.join('.')).join(' '),
    );
    // Senza codice: chi recupera lo storico non deve buttare le pagine lette.
    throw new BankError(
      'La banca ha risposto in un modo che Cash non conosce. Riprova più tardi.',
    );
  }
  const page = async (path: string) =>
    shaped(transactionPage, await read<unknown>(path));

  const banks = async () =>
    (
      await call<{ aspsps: Aspsp[] }>(
        'GET',
        '/aspsps?country=IT&psu_type=personal&service=AIS',
      )
    ).aspsps;

  return {
    application: () =>
      call<{ active: boolean; environment: string; redirect_urls: string[] }>(
        'GET',
        '/application',
      ),
    banks,
    async bank(name: string): Promise<Aspsp> {
      const aspsps = await banks();
      const key = (text: string) => text.toLowerCase().replace(/[^a-z\d]/g, '');
      const found =
        aspsps.find((item) => item.name === name) ??
        aspsps.find((item) => key(item.name) === key(name)) ??
        aspsps.find((item) => key(item.name).startsWith(key(name)));
      if (!found)
        throw new BankError(`${name} non è fra le banche di Enable Banking.`);
      return found;
    },
    authorize: (input: {
      /** Anche oltre i 90 giorni: la banca può chiedere una conferma in più. */
      history: boolean;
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
          transactions_extended_history: input.history,
        },
        aspsp: { name: input.aspsp.name, country: input.aspsp.country },
        state: input.state,
        redirect_url: input.redirectUrl,
        psu_type: 'personal',
        language: 'it',
      }),
    session: async (code: string) =>
      shaped(
        bankSession,
        await call<unknown>('POST', '/sessions', { code }),
      ) as {
        session_id: string;
        accounts: BankAccountResource[];
        access?: { valid_until?: string };
      },
    closeSession: (id: string) =>
      call('DELETE', `/sessions/${encodeURIComponent(id)}`),
    async balance(uid: string): Promise<{
      booked: Balance | undefined;
      spendable: Balance | undefined;
      /** Tutti i saldi, come arrivano. */
      raw: Balance[];
    }> {
      const { balances: list } = shaped(
        z.object({ balances: z.array(z.unknown()) }),
        await read<unknown>(`/accounts/${encodeURIComponent(uid)}/balances`),
      );
      // Un saldo che non si sa leggere non ferma gli altri.
      const balances = list.flatMap((item) => {
        const parsed = bankBalance.safeParse(item);
        return parsed.success ? [parsed.data] : [];
      });
      const first = (...types: string[]) =>
        types
          .map((type) => balances.find((item) => item.balance_type === type))
          .find((item) => item?.balance_amount.currency === 'EUR');
      return {
        // Il saldo contabile, o quello disponibile se la banca dà solo questo.
        booked: first('CLBD', 'ITBD', 'CLAV', 'ITAV'),
        // Disponibile adesso, a fine giornata, oppure previsto.
        spendable: first('ITAV', 'CLAV', 'XPCD'),
        raw: balances,
      };
    },
    /** La scheda del conto, che di solito arriva solo con il consenso. */
    details: (uid: string) =>
      read<unknown>(`/accounts/${encodeURIComponent(uid)}/details`),
    /** Una pagina di tutto ciò che la banca conserva, anche vuota. */
    history(uid: string, key: string | null): Promise<TransactionPage> {
      const query = new URLSearchParams({ strategy: 'longest' });
      if (key) query.set('continuation_key', key);
      return page(`/accounts/${encodeURIComponent(uid)}/transactions?${query}`);
    },
    /** Le righe come arrivano: le legge e le conta `readTransactions`. */
    async transactions(uid: string, from: string): Promise<unknown[]> {
      const all: unknown[] = [];
      let key: string | undefined;
      for (let count = 0; count < 40; count += 1) {
        const query = new URLSearchParams({ date_from: from });
        if (key) query.set('continuation_key', key);
        const data = await page(
          `/accounts/${encodeURIComponent(uid)}/transactions?${query}`,
        );
        all.push(...data.transactions);
        if (!data.continuation_key) return all;
        key = data.continuation_key;
      }
      throw new BankError('Troppi movimenti in una sola lettura.');
    },
  };
}
export type EnableBanking = Awaited<ReturnType<typeof enableBanking>>;
