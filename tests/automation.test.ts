import {
  decodeProtectedHeader,
  exportPKCS8,
  exportSPKI,
  generateKeyPair,
  jwtVerify,
} from 'jose';
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import { purchaseOf, readableDescription } from '../src/domain/bank-text';
import { categorizer } from '../src/domain/categorize';
import type {
  Bootstrap,
  Transaction,
  Wealth,
  HistoryStep,
} from '../src/domain/model';
import { parsePaypalReceipt } from '../src/domain/paypal';
import { reconcile } from '../src/domain/reconcile';
import { pairTransfers, type Movable } from '../src/domain/transfers';
import { createApp } from '../worker/app';
import {
  bankAccountName,
  romeDate,
  runDaily,
  syncBanks,
} from '../worker/automation';
import type { Env } from '../worker/env';
import { receive } from '../worker/inbox';
import { shiftDays } from '../src/domain/dates';
import { invite, ORIGIN, testEnv } from './helpers';

const today = romeDate();
const ago = (days: number) => shiftDays(today, -days);

interface AuthBody {
  state: string;
  access: { transactions_extended_history: boolean };
}

describe('riconciliazione', () => {
  const row = (date: string, amount: number, text = '') => ({
    date,
    amount,
    text,
  });

  it('abbina per codice, poi per data, una volta sola', () => {
    expect(
      reconcile(
        [
          row('2026-03-10', -5_00, 'ADDEBITO 0123456789012345'),
          row('2026-03-10', -5_00, 'BAR'),
          row('2026-03-10', -5_00, 'ALTRO'),
        ],
        [
          row('2026-03-10', -5_00, 'Bar centrale'),
          row('2026-03-12', -5_00, 'COD. DISP. 0123456789012345'),
        ],
      ),
    ).toEqual([1, 0, undefined]);
  });

  it('non abbina importi diversi o date lontane', () => {
    expect(
      reconcile(
        [row('2026-03-10', -5_00), row('2026-03-10', 5_00)],
        [row('2026-03-16', -5_00), row('2026-03-10', -5_01)],
      ),
    ).toEqual([undefined, undefined]);
  });
});

describe('trasferimenti in famiglia', () => {
  const row = (id: string, amount: number, extra: Partial<Movable> = {}) => ({
    id,
    accountId: amount < 0 ? 'a' : 'b',
    date: '2026-03-10',
    amount,
    text: 'Bonifico',
    ...extra,
  });
  const NONE = { linked: [], proposed: [] };
  const FAMILY = ['Anna Rossi', 'Bruno Bianchi'];
  const pair = (out: string, into: string, family = FAMILY) =>
    pairTransfers(
      [row('1', -5, { text: out }), row('2', 5, { text: into })],
      family,
    );
  it('unisce la coppia con lo stesso codice', () => {
    const code = { text: 'Bonifico 0123456789012345' };
    expect(
      pairTransfers([row('1', -5, code), row('2', 5), row('3', 5, code)]),
    ).toEqual({ linked: [['1', '3']], proposed: [] });
  });
  it('senza una prova propone soltanto', () => {
    expect(pairTransfers([row('1', -5), row('2', 5)])).toEqual({
      linked: [],
      proposed: [['1', '2']],
    });
    expect(
      pair(
        'BONIFICO SEPA MARIO ROSSI IDRAULICA FATTURA 12',
        'BONIFICO SEPA MARIA BIANCHI REGALO',
      ),
    ).toEqual({ linked: [], proposed: [['1', '2']] });
  });
  it.each([
    ['la parola giroconto', 'Giroconto', 'Bonifico'],
    [
      'il nome di un familiare',
      'Bonifico a favore di Bruno Bianchi',
      'Bonifico',
    ],
    [
      'i due nomi',
      'Bonifico a favore di Bianchi Bruno',
      'Bonifico ricevuto da Anna Rossi',
    ],
    ['un conto, non una persona', 'Giroconto verso conto deposito', 'Bonifico'],
  ])('unisce da sola con %s', (_name, out, into) => {
    expect(pair(out, into)).toEqual({ linked: [['1', '2']], proposed: [] });
  });
  it('chi nomina un estraneo non è un giroconto, anche senza intestatario', () => {
    expect(
      pair(
        'Bonifico a favore di Mario Rossi Idraulica fattura 12',
        'Bonifico ricevuto da Maria Bianchi regalo',
        ['Anna Verdi'],
      ),
    ).toEqual(NONE);
    expect(pair('Giroconto', 'Bonifico ricevuto da Maria Neri')).toEqual(NONE);
  });
  it('un nome a metà resta una proposta', () => {
    // Un soprannome in Famiglia, o un parente con lo stesso cognome.
    expect(pair('Bonifico a favore di Bruno', 'Bonifico')).toEqual({
      linked: [],
      proposed: [['1', '2']],
    });
    expect(pair('Bonifico a favore di Carla Rossi', 'Bonifico')).toEqual({
      linked: [],
      proposed: [['1', '2']],
    });
  });
  it('il proprio nome nel testo libero non prova nulla', () => {
    const own = { holder: 'ROSSI ANNA', text: 'BONIFICO SEPA ANNA ROSSI' };
    expect(pairTransfers([row('1', -5, own), row('2', 5)], FAMILY)).toEqual({
      linked: [],
      proposed: [['1', '2']],
    });
    const other = { holder: 'ROSSI ANNA', text: 'BONIFICO SEPA BRUNO BIANCHI' };
    expect(pairTransfers([row('1', -5, other), row('2', 5)], FAMILY)).toEqual({
      linked: [['1', '2']],
      proposed: [],
    });
  });
  it('l’intestatario riconosciuto da un lato e un estraneo dall’altro si propone', () => {
    expect(
      pairTransfers(
        [
          row('1', -5, {
            holder: 'ROSSI ANNA',
            text: 'Bonifico a favore di Carlo Neri',
          }),
          row('2', 5, { text: 'Bonifico ricevuto da Anna Rossi' }),
        ],
        FAMILY,
      ),
    ).toEqual({ linked: [], proposed: [['1', '2']] });
  });
  it('in un gruppo, il giroconto certo non prende la riga sbagliata', () => {
    expect(
      pairTransfers([
        row('1', -5),
        row('2', -5, { text: 'Giroconto', date: '2026-03-11' }),
        row('3', 5, { text: 'Giroconto', date: '2026-03-11' }),
        row('4', 5),
      ]),
    ).toEqual({ linked: [['2', '3']], proposed: [['1', '4']] });
  });
  it.each([
    ['ambigua', [row('1', -5), row('2', 5), row('3', 5)]],
    ['stesso conto', [row('1', -5), row('2', 5, { accountId: 'a' })]],
    ['lontana', [row('1', -5), row('2', 5, { date: '2026-03-14' })]],
    ['acquisto', [row('1', -5, { text: 'POS bar' }), row('2', 5)]],
  ])('non unisce né propone una coppia %s', (_name, rows) => {
    expect(pairTransfers(rows)).toEqual(NONE);
  });
});

describe('categorie dallo storico', () => {
  const choose = categorizer(
    [{ matchText: 'farmacia', categoryId: 'salute' }],
    [
      {
        description: 'Bar Demo Centro',
        importKey: null,
        categoryId: 'ristoranti',
      },
      {
        description: 'Rata casa',
        importKey: '1:["2026-01-01",null,"Pag.finanziamento Rateale",-100]',
        categoryId: 'casa',
      },
      {
        description: 'Netflix (PayPal)',
        importKey: '1:["2026-01-01",null,"Addebito PayPal Europe",-100]',
        categoryId: 'svago',
      },
      { description: 'Bonifico vario', importKey: null, categoryId: 'a' },
      { description: 'Bonifico vario', importKey: null, categoryId: 'b' },
    ],
  );
  it('riconosce descrizioni uguali, più lunghe e quella originale', () => {
    expect(choose.bank('BAR DEMO CENTRO 12/031015 Carta n. 1')).toBe(
      'ristoranti',
    );
    expect(choose.bank('Pag.finanziamento Rateale 123')).toBe('casa');
    expect(choose.bank('Farmacia Bar Demo Centro')).toBe('salute');
    expect(choose.paypal('NETFLIX SERVICES ITA')).toBe('svago');
  });
  it('nel dubbio non sceglie', () => {
    expect(choose.bank('Bonifico vario')).toBeNull();
    expect(choose.bank('Addebito PayPal Europe')).toBeNull();
  });
});

const payment = (merchant: string, amount: string, date: string, id: string) =>
  `<html><head><style>p{}</style></head><body><p>Ciao Anna</p><p>Hai pagato ${amount}&nbsp;€ EUR a ${merchant}</p>
  <table><tr><td>Commerciante</td><td>${merchant}</td></tr><tr><td>Data transazione</td><td>${date}</td></tr></table>
  <p>Subtotale ${amount} €</p><p>Hai pagato ${merchant} con</p>
  <p>Banca Demo Conto corrente &bull;&bull;1234</p><p>${amount} € EUR</p><p>Codice transazione: ${id}</p></body></html>`;

describe('descrizioni della banca', () => {
  it.each([
    [
      'PAGAM. TRAMITE POS BAR DEMO VIA ROMA30/12-20:59 - Carta n.1234 XXXX XXXX XX99ABI : 01234 COD.1/2',
      'Bar Demo Via Roma',
    ],
    [
      'PAGAM. TRAMITE POS Pagamento su POS NEGOZIO 28/12-12:12 - Carta n.1234',
      'Negozio',
    ],
    [
      'PAGAMENTO POS EFFETTUATO IL 24/12/2026 ALLE ORE 12:38 MEDIANTE LA CARTA 1234 XXXX XXXX XX99 PRESSO BAR DEMO ROMA ROMA',
      'Bar Demo Roma',
    ],
    [
      'PAGAMENTO ADUE COD. DISP.: 0123456789012345 NOME: Luce Demo S.p.A. MANDATO: 42',
      'Luce Demo S.p.A.',
    ],
    [
      'COMM/SP ADUE COD DISP.: 0123456789012345 NOME: PayPal Europe S.a.r.l. et Cie S.C.A MANDATO: X1',
      'Commissione addebito PayPal',
    ],
    ['Bonifico da Mario', 'Bonifico da Mario'],
  ])('%s', (text, expected) => {
    expect(readableDescription(text)).toBe(expected);
  });

  it.each([
    [
      'PAGAMENTO POS EFFETTUATO IL 30/12/2026 ALLE ORE 12:38 MEDIANTE',
      '2027-01-04',
      '2026-12-30 12:38',
    ],
    [
      'Pagamento POS effettuato il 30/12/2026 alle ore 1238 mediante',
      '2026-12-30',
      '2026-12-30 12:38',
    ],
    // Senza anno: quello prima, se la banca registra a gennaio.
    [
      'PAGAM. TRAMITE POS BAR ROMA30/12-20:59 - Carta n.1234',
      '2027-01-02',
      '2026-12-30 20:59',
    ],
    [
      'PAGAM. TRAMITE POS NEGOZIO 1230/12-20:59 - Carta n.1234',
      '2026-12-31',
      '2026-12-30 20:59',
    ],
    [
      'PAGAM. TRAMITE POS BAR ROMA 02/01-08:05 - Carta',
      '2027-01-04',
      '2027-01-02 08:05',
    ],
    // Date impossibili, future o troppo lontane.
    ['PAGAMENTO POS EFFETTUATO IL 31/02/2026 ALLE ORE 12:38', '2026-03-02', ''],
    ['PAGAMENTO POS EFFETTUATO IL 05/01/2027 ALLE ORE 12:38', '2027-01-04', ''],
    ['PAGAM. TRAMITE POS BAR 10/06-20:59 - Carta', '2027-01-02', ''],
    // Non è un acquisto con la carta.
    ['INVIO BANCOMAT PAY del 30/12-20:59', '2027-01-02', ''],
  ])('data d’acquisto: %s', (text, bankDate, expected) => {
    const found = purchaseOf(text, bankDate);
    expect(found ? `${found.date} ${found.time}` : '').toBe(expected);
  });

  it('ritrova la categoria dell’estratto Excel e delle commissioni', () => {
    const { bank } = categorizer(
      [],
      [
        {
          description:
            'Addebito diretto disposto a favore di LUCE DEMO S P A MANDATO 42',
          importKey: null,
          categoryId: 'bollette',
        },
        {
          description: 'Commissione addebito PayPal',
          importKey: null,
          categoryId: 'tasse',
        },
      ],
    );
    expect(bank('Luce Demo S.p.A.')).toBe('bollette');
    expect(bank('Commissione addebito PayPal')).toBe('tasse');
    expect(bank('PayPal')).toBeNull();
  });
});

it('riconosce un conto della banca anche se ha solo l’intestatario', () => {
  const row = { name: 'DEMO ANNA', holder: 'DEMO ANNA', iban: null };
  expect(
    [
      { ...row, kind: 'CACC', iban: 'XX00DEMO1234' },
      { ...row, kind: 'CARD' },
      { ...row, kind: '', name: 'Conto' },
      { ...row, kind: 'CACC', name: 'Conto Giovani', iban: 'XX00DEMO5678' },
    ].map(bankAccountName),
  ).toEqual([
    'Conto corrente ••1234',
    'Carta',
    'Conto',
    'Conto Giovani ••5678',
  ]);
});

describe('ricevute PayPal', () => {
  it('legge un pagamento', () => {
    expect(
      parsePaypalReceipt(
        payment(
          'NEGOZIO DEMO SPA...',
          '1.011,99',
          '31 dic 2026',
          'ABC123DEF456GHI78',
        ),
      ),
    ).toEqual({
      id: 'ABC123DEF456GHI78',
      date: '2026-12-31',
      merchant: 'NEGOZIO DEMO SPA',
      amount: 1011_99,
      notes: '',
    });
  });
  it('legge una rata di Paga in 3 rate con il residuo', () => {
    const html = `<p>Hai effettuato un pagamento di 30,10 € EUR per il tuo piano Paga in 3 rate con Demo S.p.A.. Il pagamento è stato addebitato sul metodo di pagamento (Conto bancario) le cui ultime cifre sono x-1234 in data 21 dicembre 2026.</p>
      <p>Importo del pagamento 30,10 € EUR</p><p>Inviato in data</p><p>21 dicembre 2026</p><p>Commerciante Demo S.p.A.</p><p>Saldo attuale</p><p>30,09 € EUR</p>
      <a href="https://example.com/?plan_id=11111111-2222-3333-4444-555555555555&amp;x=1">Accedi</a>`;
    expect(parsePaypalReceipt(html)).toEqual({
      id: 'rata:11111111-2222-3333-4444-555555555555:2026-12-21:3010',
      date: '2026-12-21',
      merchant: 'Demo S.p.A.',
      amount: 30_10,
      notes: 'Rata PayPal «Paga in 3 rate», restano 30,09 €',
    });
  });
  it('usa gli euro addebitati per un acquisto in valuta', () => {
    const html = payment('Demo Inc.', '17,62', '29 ott 2026', 'ABC123DEF456')
      .replace('17,62&nbsp;€ EUR', '17,62 $ USD')
      .replace('<p>17,62 € EUR</p>', '<p>15,80 € EUR</p>');
    expect(parsePaypalReceipt(html)).toMatchObject({ amount: 15_80 });
  });
  it('ignora altri messaggi e gli acquisti fuori dal conto', () => {
    expect(parsePaypalReceipt('<p>Accesso da nuovo dispositivo</p>')).toBe(
      undefined,
    );
    expect(
      parsePaypalReceipt(
        payment('Demo', '5,00', '1 gen 2026', 'ABC123DEF456').replace(
          'Conto corrente',
          'Saldo PayPal',
        ),
      ),
    ).toBe(undefined);
  });
});

describe('sincronizzazione', () => {
  let env: Env;
  let dispose: () => Promise<void>;
  const publicKeys = new Map<string, CryptoKey>();
  const ANNA = 'anna@example.com';
  const BRUNO = 'bruno@example.com';
  let who = ANNA;
  const app = createApp(async () => who);
  const calls: {
    kid?: string | undefined;
    method: string;
    path: string;
    body: unknown;
    /** Gli header che dichiarano presente la persona. */
    psu: Record<string, string>;
  }[] = [];
  /** La banca pretende un header che il browser non manda. */
  let picky = false;
  let bankRows: unknown[] = [];
  let failure: Response | undefined;
  const BROWSER = {
    'CF-Connecting-IP': '203.0.113.7',
    'User-Agent': 'Browser demo',
    'Accept-Language': 'it-IT',
  };
  const PRESENT = {
    'psu-ip-address': '203.0.113.7',
    'psu-user-agent': 'Browser demo',
    'psu-accept-language': 'it-IT',
  };
  const BANK_ACCOUNTS = [
    {
      uid: 'conto-uid',
      identification_hash: 'conto-hash',
      product: 'Conto demo',
      cash_account_type: 'CACC',
    },
    {
      uid: 'carta-uid',
      identification_hash: 'carta-hash',
      product: 'Carta demo',
      cash_account_type: 'CARD',
    },
  ];
  /** I conti restituiti dal prossimo consenso. */
  let consent: typeof BANK_ACCOUNTS;
  /** Movimenti diversi per conto, al posto di `bankRows`. */
  let rowsByUid: Record<string, unknown[]>;
  let application: Record<string, unknown>;
  let extraBalances: unknown[];
  let bankBalance = 123_45;
  /** La fine del percorso di cui la banca ha raggiunto il limite. */
  let rateLimited = '';
  /** Le pagine dello storico completo; senza, la banca non ne ha. */
  let history: Record<string, unknown[][]>;
  let historyFailure: ((page: number) => Response | undefined) | undefined;
  /** Le registrazioni arrivate al pannello di Enable Banking. */
  let registered: { token: string | null; body: Record<string, unknown> }[];
  let panel: () => Response;
  const OWN_APP = '11111111-2222-4333-8444-555555555555';
  let ownKey: string;

  const tx = (
    ref: string | null,
    date: string,
    amount: number,
    text: string,
    extra = {},
  ) => ({
    entry_reference: ref,
    transaction_amount: {
      currency: 'EUR',
      amount: (Math.abs(amount) / 100).toFixed(2),
    },
    credit_debit_indicator: amount < 0 ? 'DBIT' : 'CRDT',
    status: 'BOOK',
    booking_date: date,
    remittance_information: [text],
    ...extra,
  });

  async function call<T = unknown>(
    method: string,
    path: string,
    body?: unknown,
  ) {
    const response = await app.request(
      `${ORIGIN}/api${path}`,
      {
        method,
        headers: {
          Origin: ORIGIN,
          'Content-Type': 'application/json',
          ...BROWSER,
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      },
      env,
    );
    const text = await response.text();
    return {
      status: response.status,
      location: response.headers.get('Location'),
      body: (text ? JSON.parse(text) : undefined) as T,
    };
  }
  const account = async (name: string, extra = {}) =>
    (
      await call<{ id: string }>('POST', '/accounts', {
        name,
        kind: 'bank',
        bank: null,
        ownerId: null,
        openingBalance: 0,
        archived: false,
        ...extra,
      })
    ).body.id;
  const all = async () =>
    (
      await call<Transaction[]>(
        'GET',
        '/transactions?from=2000-01-01&to=2099-12-31',
      )
    ).body;
  const state = async () =>
    (await call<Bootstrap>('GET', '/bootstrap')).body.automation;
  const importRow = (accountId: string, extra = {}) => ({
    accountId,
    date: ago(3),
    description: 'Bar Demo Centro',
    amount: -5_00,
    categoryId: 'ristoranti',
    paidBy: null,
    notes: '',
    excluded: false,
    transferId: null,
    ...extra,
  });
  const importRows = (rows: unknown[]) =>
    call<{ added: number; present: number }>('POST', '/imports', {
      fileName: 'demo.xlsx',
      rows,
      coverage: null,
    });
  /** Una spesa fatta con la carta prima dell'addebito. */
  const SPENT = {
    date: ago(31),
    description: 'Spesa con la carta',
    categoryId: null,
    paidBy: null,
    notes: '',
    excluded: false,
  };
  const sync = () =>
    call<{ added: number; errors: string[] }>('POST', '/bank/sync', {});

  async function connect(accountId: string) {
    const started = await call<{ url: string }>('POST', '/bank/connect', {
      accountId,
    });
    expect(started.body).toEqual({ url: 'https://banca.example/consenso' });
    const auth = calls.findLast((item) => item.path === '/auth')!.body as {
      state: string;
      redirect_url: string;
    };
    expect(auth.redirect_url).toBe(`${ORIGIN}/api/bank/callback`);
    return call('GET', `/bank/callback?code=abc&state=${auth.state}`);
  }

  beforeAll(async () => {
    ({ env, dispose } = await testEnv());
    const keys = await generateKeyPair('RS256', { extractable: true });
    publicKeys.set('app-demo', keys.publicKey);
    const own = await generateKeyPair('RS256', { extractable: true });
    publicKeys.set(OWN_APP, own.publicKey);
    ownKey = await exportPKCS8(own.privateKey);
    env.EB_KEYS_SECRET = 'segreto-di-prova-lungo-almeno-32-caratteri';
    // Come arriva da un segreto incollato su una riga sola.
    env.EB_PRIVATE_KEY = (await exportPKCS8(keys.privateKey)).replace(
      /\n/g,
      '\\n',
    );
    env.EB_APP_ID = 'app-demo';
    env.PAYPAL_INBOX = 'ricevute-demo@posta.example.com';
    vi.stubGlobal('fetch', async (input: string | URL, init?: RequestInit) => {
      const url = new URL(String(input));
      if (url.hostname === 'www.borsaitaliana.it')
        return new Response(
          'IT0001234567 <span class="t-text -formatPrice">\n<strong>71,25</strong>',
        );
      if (url.href === 'https://enablebanking.com/api/applications') {
        registered.push({
          token: new Headers(init?.headers).get('Authorization'),
          body: JSON.parse(String(init?.body)),
        });
        return panel();
      }
      expect(url.hostname).toBe('api.enablebanking.com');
      const token = new Headers(init?.headers).get('Authorization')!.slice(7);
      const { kid } = decodeProtectedHeader(token);
      await jwtVerify(token, publicKeys.get(kid!)!, {
        issuer: 'enablebanking.com',
        audience: 'api.enablebanking.com',
      });
      const psu = Object.fromEntries(
        [...new Headers(init?.headers)].filter(([name]) =>
          name.startsWith('psu-'),
        ),
      );
      calls.push({
        kid,
        method: init?.method ?? 'GET',
        path: url.pathname + url.search,
        body: init?.body ? JSON.parse(String(init.body)) : undefined,
        psu,
      });
      if (picky && Object.keys(psu).length)
        return Response.json(
          { error: 'PSU_HEADER_NOT_PROVIDED' },
          { status: 422 },
        );
      if (failure) return failure.clone();
      if (rateLimited && url.pathname.endsWith(rateLimited))
        return Response.json(
          { error: 'ASPSP_RATE_LIMIT_EXCEEDED' },
          { status: 429 },
        );
      if (url.pathname === '/aspsps')
        return Response.json({
          aspsps: [
            {
              name: 'Intesa Sanpaolo',
              country: 'IT',
              maximum_consent_validity: 15_552_000,
            },
            { name: 'Banca 24 Demo', country: 'IT' },
          ],
        });
      if (url.pathname === '/application') return Response.json(application);
      if (url.pathname === '/auth')
        return Response.json({ url: 'https://banca.example/consenso' });
      if (url.pathname === '/sessions')
        return Response.json({
          session_id: 'sessione',
          accounts: consent,
        });
      if (url.pathname.endsWith('/balances'))
        return Response.json({
          balances: [
            {
              balance_type: 'CLBD',
              balance_amount: {
                currency: 'EUR',
                amount: (bankBalance / 100).toFixed(2),
              },
              reference_date: today,
            },
            ...extraBalances,
          ],
        });
      const uid = url.pathname.split('/')[2]!;
      if (url.pathname.endsWith('/details'))
        return Response.json({ uid, credit_limit: null, usage: 'PRIV' });
      if (url.searchParams.get('strategy') === 'longest') {
        const page = Number(url.searchParams.get('continuation_key') ?? 0);
        const failed = historyFailure?.(page);
        if (failed) return failed;
        const pages = history[uid] ?? [[]];
        return Response.json({
          transactions: pages[page],
          continuation_key: page + 1 < pages.length ? String(page + 1) : null,
        });
      }
      if (rowsByUid[uid])
        return Response.json({ transactions: rowsByUid[uid] });
      // Due pagine: la seconda contiene l'ultima riga.
      const second = url.searchParams.get('continuation_key') === 'p2';
      return Response.json({
        transactions: second ? bankRows.slice(-1) : bankRows.slice(0, -1),
        continuation_key: second || !bankRows.length ? null : 'p2',
      });
    });
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });
  afterAll(async () => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    await dispose();
  });
  beforeEach(async () => {
    calls.length = 0;
    bankRows = [];
    failure = undefined;
    picky = false;
    who = ANNA;
    consent = BANK_ACCOUNTS;
    rowsByUid = {};
    extraBalances = [];
    bankBalance = 123_45;
    rateLimited = '';
    history = {};
    historyFailure = undefined;
    registered = [];
    panel = () => Response.json({ app_id: OWN_APP });
    application = {
      active: true,
      environment: 'PRODUCTION',
      redirect_urls: [`${ORIGIN}/api/bank/callback`],
    };
    await env.DB.batch(
      [
        'paypal_receipts',
        'settings',
        'bank_requests',
        'bank_history_pages',
        'bank_login_accounts',
        'bank_logins',
        'bank_apps',
        'bank_app_drafts',
        'transactions',
        'account_imports',
        'accounts',
      ].map((table) => env.DB.prepare(`DELETE FROM ${table}`)),
    );
  });

  it('collega la banca, riconosce i movimenti importati e aggiunge i nuovi', async () => {
    const id = await account('Conto', { bank: 'Intesa Sanpaolo' });
    await importRows([
      importRow(id),
      importRow(id),
      importRow(id, { date: ago(2), amount: -20_00, description: 'Benzina' }),
    ]);
    bankRows = [
      tx('r1', ago(3), -5_00, 'BAR DEMO CENTRO'),
      // Contabilizzato due giorni dopo la data dell'estratto.
      tx('r2', ago(1), -5_00, 'BAR DEMO CENTRO'),
      tx('r3', ago(2), -20_00, 'POS BENZINA'),
      tx('r4', ago(0), -5_00, 'BAR DEMO CENTRO 0912'),
      tx('r5', ago(0), -9_00, 'IN ATTESA', { status: 'PDNG' }),
      tx('r6', ago(0), 100_00, 'stipendio', {
        debtor: { name: 'Azienda Demo' },
      }),
    ];
    const done = await connect(id);
    expect(done).toMatchObject({
      status: 302,
      location: '/conti?banca=collegata',
    });

    const items = await all();
    expect(items).toHaveLength(5);
    expect(items.filter((item) => item.date === today)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          amount: -5_00,
          categoryId: 'ristoranti',
          imported: true,
        }),
        expect.objectContaining({
          amount: 100_00,
          description: 'Azienda Demo stipendio',
        }),
      ]),
    );
    const automation = await state();
    expect(automation.connections).toMatchObject([
      { bank: 'Intesa Sanpaolo', lastError: null },
    ]);
    expect(automation.bankAccounts).toMatchObject([
      { id: 'carta-hash', accountId: null },
      { id: 'conto-hash', accountId: id, balance: 123_45 },
    ]);

    // Una seconda lettura non aggiunge nulla.
    expect((await sync()).body).toEqual({ added: 0, errors: [] });
    expect(await all()).toHaveLength(5);
    // Nemmeno l'estratto Excel dello stesso periodo.
    expect(
      (
        await importRows([
          importRow(id, { date: today, description: 'Bar Demo Centro Srl' }),
          importRow(id, { date: ago(20), description: 'Vecchio' }),
        ])
      ).body,
    ).toEqual({ added: 1, present: 1 });
    expect(await all()).toHaveLength(6);
    expect((await sync()).body.added).toBe(0);
  });

  it('tiene i pagamenti in sospeso fuori dai movimenti finché non sono registrati', async () => {
    const id = await account('Conto', { bank: 'Intesa Sanpaolo' });
    const waiting = {
      status: 'PDNG',
      booking_date: null,
      value_date: null,
    };
    extraBalances = [
      {
        balance_type: 'ITAV',
        balance_amount: { currency: 'EUR', amount: '100.00' },
      },
    ];
    rowsByUid = {
      'conto-uid': [
        tx('a', ago(1), -5_00, 'REGISTRATO'),
        tx('a', ago(1), -5_00, 'REGISTRATO', { status: 'PDNG' }),
        tx(null, today, -23_45, 'NEGOZIO DEMO', waiting),
      ],
    };
    await connect(id);
    const row = async () =>
      (await state()).bankAccounts.find((item) => item.accountId === id)!;
    expect(await all()).toHaveLength(1);
    expect(await row()).toMatchObject({
      balance: 123_45,
      spendable: 100_00,
      pending: [{ date: today, amount: -23_45, description: 'NEGOZIO DEMO' }],
    });

    // Quando la banca lo registra, con altro codice e testo, c'è una volta sola.
    extraBalances = [];
    rowsByUid = {
      'conto-uid': [
        tx('a', ago(1), -5_00, 'REGISTRATO'),
        tx('b', today, -23_45, 'POS NEGOZIO DEMO ROMA'),
      ],
    };
    await sync();
    expect(await all()).toHaveLength(2);
    expect(await row()).toMatchObject({ spendable: null, pending: [] });
  });

  const step = () => call<HistoryStep>('POST', '/bank/history', {});
  /** Come fa l'app: un passo dopo l'altro, finché c'è da leggere. */
  const recover = async () => {
    const reads: NonNullable<HistoryStep['read']>[] = [];
    for (let count = 0; count < 50; count += 1) {
      const { status, body } = await step();
      expect(status).toBe(200);
      if (body.done) return reads;
      if (body.read) reads.push(body.read);
    }
    throw new Error('Lo storico non finisce.');
  };
  const balances = async () =>
    Object.fromEntries(
      (await call<Bootstrap>('GET', '/bootstrap')).body.accounts.map((item) => [
        item.name,
        item.balance,
      ]),
    );
  const bankAccount = async (id: string) =>
    (await state()).bankAccounts.find((item) => item.accountId === id)!;

  it('a chi collega la banca dà tutto lo storico, con lo stesso saldo', async () => {
    const id = await account('Conto', { bank: 'Intesa Sanpaolo' });
    const recent = tx('n1', ago(2), -5_00, 'BAR DEMO');
    rowsByUid = { 'conto-uid': [recent] };
    // Pagine vuote nel mezzo, e più di quante ne legga un solo passo.
    history = {
      'conto-uid': [
        [recent],
        [],
        ...Array.from({ length: 45 }, (_, index) => [
          tx(`v${index}`, ago(200 + index), -1_00 - index, 'SPESA VECCHIA'),
        ]),
        [],
      ],
    };
    await connect(id);
    expect(
      (calls.find((item) => item.path === '/auth')!.body as AuthBody).access
        .transactions_extended_history,
    ).toBe(true);
    expect(await balances()).toEqual({ Conto: 123_45 });
    expect(await bankAccount(id)).toMatchObject({
      historyPending: true,
      historyFrom: null,
    });

    expect(await recover()).toEqual([
      { accountId: id, from: ago(244), added: 45 },
    ]);
    expect(await all()).toHaveLength(46);
    expect(await balances()).toEqual({ Conto: 123_45 });
    expect(await bankAccount(id)).toMatchObject({
      historyPending: false,
      historyFrom: ago(244),
      historyAdded: 45,
    });
    // Le letture chieste da chi è presente lo dicono alla banca.
    expect(
      calls.findLast((item) => item.path.includes('longest'))!.psu,
    ).not.toEqual({});

    // La lettura del giorno dopo non aggiunge nulla.
    await sync();
    expect(await all()).toHaveLength(46);
    expect(await recover()).toEqual([]);
  });

  it('recupera lo storico di chi è già collegato, senza doppioni', async () => {
    const id = await account('Conto', { bank: 'Intesa Sanpaolo' });
    // Un estratto già importato, con date e testi un po' diversi.
    await call('POST', '/imports', {
      fileName: 'estratto.xlsx',
      rows: [
        importRow(id, { date: ago(150), amount: -30_00 }),
        importRow(id, { date: ago(120), amount: -20_00 }),
        importRow(id, { date: ago(119), amount: -20_00 }),
      ],
      coverage: { accountId: id, from: ago(160), to: ago(100) },
    });
    const recent = tx('n1', ago(2), -5_00, 'BAR DEMO');
    rowsByUid = { 'conto-uid': [recent] };
    await connect(id);
    // Come chi si era collegato prima che Cash leggesse lo storico.
    await env.DB.prepare('UPDATE bank_logins SET history_until = NULL').run();
    expect(await bankAccount(id)).toMatchObject({
      historyPending: false,
      historyFrom: null,
    });
    expect(await recover()).toEqual([]);

    history = {
      'conto-uid': [
        [
          recent,
          tx('a', ago(118), -20_00, 'POS ALTRO TESTO'),
          tx('b', ago(119), -20_00, 'POS ALTRO TESTO'),
          tx('c', ago(148), -30_00, 'POS ALTRO TESTO'),
          // Nel periodo dell'estratto, che è completo: non è un movimento nuovo.
          tx('d', ago(130), -99_00, 'RIGA NON ABBINATA'),
          tx('e', ago(170), -7_00, 'PRIMA DELL ESTRATTO'),
        ],
      ],
    };
    const [login] = (await state()).connections;
    await call('POST', '/bank/connect', { connectionId: login!.id });
    const auth = calls.findLast((item) => item.path === '/auth')!
      .body as AuthBody;
    expect(auth.access.transactions_extended_history).toBe(true);
    await call('GET', `/bank/callback?code=abc&state=${auth.state}`);
    expect(await recover()).toEqual([
      { accountId: id, from: ago(170), added: 1 },
    ]);
    expect((await all()).map((item) => item.amount).sort()).toEqual(
      [-5_00, -7_00, -20_00, -20_00, -30_00].sort(),
    );
    expect(await balances()).toEqual({ Conto: 123_45 });

    // Lo storico si chiede una volta: poi il rinnovo ha una conferma sola.
    await call('POST', '/bank/connect', { connectionId: login!.id });
    expect(
      (calls.findLast((item) => item.path === '/auth')!.body as AuthBody).access
        .transactions_extended_history,
    ).toBe(false);
  });

  it('annota quali campi compila la banca, mai il contenuto', async () => {
    const id = await account('Conto', { bank: 'Intesa Sanpaolo' });
    const rows = [
      tx('segreto-1', ago(1), -5_00, 'NEGOZIO SEGRETO', {
        merchant_category_code: '5411',
        creditor: { name: null, 'Mario Rossi 12': 'x' },
      }),
      tx('segreto-2', ago(2), -6_00, 'NEGOZIO SEGRETO', {
        merchant_category_code: '',
      }),
    ];
    rowsByUid = { 'conto-uid': rows };
    history = { 'conto-uid': [[rows[0]], [rows[1]]] };
    await connect(id);
    await recover();
    const read = async () =>
      (
        await env.DB.prepare(
          `SELECT part || ':' || field AS name, filled, variants
            FROM bank_fields WHERE bank_account_id = 'conto-hash'`,
        ).all<{ name: string; filled: number; variants: number }>()
      ).results;
    const fields = await read();
    const count = (name: string) => {
      const row = fields.find((item) => item.name === name);
      return row && [row.filled, row.variants];
    };
    for (const part of ['transactions', 'history']) {
      expect(count(`${part}:`)).toEqual([2, 0]);
      expect(count(`${part}:merchant_category_code`)).toEqual([1, 1]);
      expect(count(`${part}:creditor.name`)).toEqual([0, 0]);
      expect(count(`${part}:creditor.(altro)`)).toEqual([1, 1]);
    }
    expect(count('transactions:entry_reference')).toEqual([2, 2]);
    expect(count('transactions:remittance_information')).toEqual([2, 1]);
    expect(count('balances:CLBD.balance_amount.amount')).toEqual([1, 1]);
    expect(count('account:product')).toEqual([1, 1]);
    expect(JSON.stringify(fields)).not.toMatch(/segreto|rossi|5411|123\.45/i);

    // Chi era già collegato: la scheda del conto si chiede una volta sola, e
    // una nuova lettura sostituisce i conteggi.
    await env.DB.prepare(
      "DELETE FROM bank_fields WHERE part = 'account'",
    ).run();
    await sync();
    await sync();
    expect(calls.filter((item) => item.path.endsWith('/details'))).toHaveLength(
      1,
    );
    expect(await read()).toEqual(
      expect.arrayContaining([
        { name: 'transactions:', filled: 2, variants: 0 },
        { name: 'account:credit_limit', filled: 0, variants: 0 },
      ]),
    );

    // Un errore nell'annotare non ferma la lettura.
    await env.DB.prepare('ALTER TABLE bank_fields RENAME TO altrove').run();
    try {
      expect((await sync()).body).toEqual({ added: 0, errors: [] });
    } finally {
      await env.DB.prepare('ALTER TABLE altrove RENAME TO bank_fields').run();
    }
  });

  const pos = (ref: string, bought: string, booked: string, amount: number) =>
    tx(
      ref,
      booked,
      amount,
      `PAGAMENTO POS EFFETTUATO IL ${bought.split('-').reverse().join('/')} ALLE ORE 08:15 MEDIANTE LA CARTA 1234 PRESSO BAR DEMO ${ref}`,
    );

  it('dà agli acquisti la data vera, anche a quelli già arrivati', async () => {
    const id = await account('Conto', { bank: 'Intesa Sanpaolo' });
    rowsByUid = {
      'conto-uid': [
        pos('a', ago(6), ago(2), -5_00),
        pos('b', ago(3), ago(1), -5_00),
        tx('c', ago(1), 50_00, 'STIPENDIO'),
      ],
    };
    await connect(id);
    const dates = async () =>
      (await all()).map(({ date, time }) => [date, time]);
    const expected = [
      [ago(1), null],
      [ago(3), '08:15'],
      [ago(6), '08:15'],
    ];
    expect(await dates()).toEqual(expected);

    // Come chi li ha ricevuti con la data contabile.
    await env.DB.prepare(
      'UPDATE transactions SET date = bank_date, time = NULL, bank_date = NULL',
    ).run();
    expect((await sync()).body).toEqual({ added: 0, errors: [] });
    expect(await dates()).toEqual(expected);

    // La banca cambia i codici: sono sempre gli stessi movimenti.
    rowsByUid = {
      'conto-uid': [
        pos('x', ago(6), ago(2), -5_00),
        pos('y', ago(3), ago(1), -5_00),
        tx('z', ago(1), 50_00, 'STIPENDIO'),
      ],
    };
    expect((await sync()).body.added).toBe(0);
    expect(await dates()).toEqual(expected);
    expect(await balances()).toEqual({ Conto: 123_45 });

    // Un estratto può avere la data d'acquisto oppure quella contabile.
    expect(
      (
        await importRows([
          importRow(id, { date: ago(6) }),
          importRow(id, { date: ago(1), amount: -5_00 }),
        ])
      ).body,
    ).toEqual({ added: 0, present: 2 });
    expect(await balances()).toEqual({ Conto: 123_45 });
  });

  it('dietro a un estratto recupera gli acquisti registrati dopo il suo inizio', async () => {
    const id = await account('Conto', { bank: 'Intesa Sanpaolo' });
    const statement = (rows: unknown[]) =>
      call('POST', '/imports', {
        fileName: 'estratto.xlsx',
        rows,
        coverage: { accountId: id, from: ago(150), to: ago(100) },
      });
    // La seconda riga ha la data contabile, sei giorni dopo l'acquisto.
    await statement([
      importRow(id, { date: ago(149), amount: -30_00 }),
      importRow(id, { date: ago(140), amount: -40_00 }),
    ]);
    rowsByUid = { 'conto-uid': [pos('n', ago(3), ago(1), -5_00)] };
    history = {
      'conto-uid': [
        [
          pos('prima', ago(152), ago(148), -7_00),
          pos('uguale', ago(149), ago(146), -30_00),
          pos('contabile', ago(146), ago(140), -40_00),
          pos('dentro', ago(130), ago(127), -99_00),
        ],
      ],
    };
    await connect(id);
    expect(await recover()).toEqual([
      { accountId: id, from: ago(148), added: 1 },
    ]);
    expect((await all()).map(({ date, amount }) => [date, amount])).toEqual([
      [ago(3), -5_00],
      [ago(140), -40_00],
      [ago(149), -30_00],
      [ago(152), -7_00],
    ]);
    expect(await balances()).toEqual({ Conto: 123_45 });
  });

  it('unisce i vecchi bonifici in famiglia quando arriva l’altro lato', async () => {
    const mine = await account('Mio', { bank: 'Intesa Sanpaolo' });
    const other = await account('Altro');
    const code = '0123456789012345';
    await importRows([
      importRow(other, {
        date: ago(300),
        amount: -50_00,
        description: `Bonifico disposto ${code}`,
      }),
    ]);
    const before = (await balances()).Altro;
    history = {
      'conto-uid': [[tx('b1', ago(300), 50_00, `BONIFICO RICEVUTO ${code}`)]],
    };
    await connect(mine);
    await recover();
    const items = await all();
    expect(items).toHaveLength(2);
    expect(items[0]!.transferId).not.toBeNull();
    expect(items[0]!.transferId).toBe(items[1]!.transferId);
    expect(await balances()).toEqual({ Mio: 123_45, Altro: before });
  });

  it('lo storico non cambia il debito di carte e mutui', async () => {
    const id = await account('Conto', { bank: 'Intesa Sanpaolo' });
    const card = await account('Carta', { kind: 'card', debitAccountId: id });
    const loan = await account('Mutuo', {
      kind: 'loan',
      openingBalance: -1000_00,
      debitAccountId: id,
    });
    await call('POST', '/transactions', {
      ...SPENT,
      date: ago(230),
      amount: -40_00,
      accountId: card,
    });
    const before = await balances();
    history = {
      'conto-uid': [
        [
          tx('s', ago(200), -40_00, 'ADDEBITO SALDO CARTA DI CREDITO'),
          tx('m', ago(210), -500_00, 'RATA MUTUO QUOTA CAPITALE 30000'),
        ],
      ],
    };
    await connect(id);
    await recover();
    expect(await balances()).toEqual({ ...before, Conto: 123_45 });
    const items = await all();
    // L'addebito è ora un trasferimento verso la carta.
    expect(items.filter((item) => item.transferId)).toHaveLength(2);
    expect(items.filter((item) => item.accountId === loan)).toHaveLength(0);
  });

  it('riprende lo storico interrotto e non lascia mai dati a metà', async () => {
    const id = await account('Conto', { bank: 'Intesa Sanpaolo' });
    history = {
      'conto-uid': Array.from({ length: 6 }, (_, index) => [
        tx(`v${index}`, ago(200 + index), -1_00, `SPESA ${index}`),
      ]),
    };
    await connect(id);
    historyFailure = (page) =>
      page === 2
        ? Response.json({ error: 'ASPSP_RATE_LIMIT_EXCEEDED' }, { status: 429 })
        : undefined;
    expect((await step()).status).toBe(502);
    expect(await all()).toHaveLength(0);
    const before = calls.length;
    historyFailure = undefined;
    // Riparte dalla terza pagina, non dalla prima.
    expect((await recover())[0]).toMatchObject({ added: 6 });
    expect(
      calls.slice(before).filter((item) => item.path.includes('longest')),
    ).toHaveLength(4);

    // Con una chiave rifiutata ricomincia da capo; scaduto il tempo, smette.
    await env.DB.prepare(
      'UPDATE bank_login_accounts SET history_from = NULL',
    ).run();
    historyFailure = (page) =>
      page === 1
        ? Response.json({ error: 'WRONG_CONTINUATION_KEY' }, { status: 422 })
        : undefined;
    expect((await step()).status).toBe(502);
    historyFailure = undefined;
    expect((await recover())[0]).toMatchObject({ added: 0 });
    expect(await all()).toHaveLength(6);

    await env.DB.prepare(
      `UPDATE bank_login_accounts SET history_from = NULL`,
    ).run();
    await env.DB.prepare(
      `UPDATE bank_logins SET history_until = '2020-01-01T00:00:00.000Z'`,
    ).run();
    expect((await step()).body).toEqual({ done: true });
  });

  it('distingue righe identiche senza identificativo della banca', async () => {
    const id = await account('Conto', { bank: 'Intesa Sanpaolo' });
    bankRows = [
      tx(null, ago(1), -1_00, 'CAFFE'),
      tx(null, ago(1), -1_00, 'CAFFE'),
    ];
    await connect(id);
    await sync();
    expect(await all()).toHaveLength(2);
  });

  it('registra carta e mutuo senza contarli due volte', async () => {
    const id = await account('Conto', { bank: 'Intesa Sanpaolo' });
    const card = await account('Carta', { kind: 'card' });
    const loan = await account('Mutuo', {
      kind: 'loan',
      openingBalance: -1000_00,
    });
    await call('POST', '/transactions', {
      ...SPENT,
      accountId: card,
      amount: -300_00,
    });
    bankRows = [
      tx('c', ago(2), -300_00, 'Addebito Saldo E/c Carta Di Credito'),
      tx(
        'm',
        ago(1),
        -310_00,
        'Pag.finanziamento Rateale Mutuo 01 Quota Capitale 25000 Quota Interessi 5800 Arretrati/altro 200',
      ),
      tx('x', ago(0), -1_00, 'altro'),
    ];
    await connect(id);
    await sync();
    const items = await all();
    expect(items).toHaveLength(6);
    const [from] = items.filter(
      (item) => item.amount === -300_00 && item.accountId === id,
    );
    const [to] = items.filter(
      (item) => item.accountId === card && item.amount > 0,
    );
    expect(from!.transferId).toBeTruthy();
    expect(to).toMatchObject({ amount: 300_00, transferId: from!.transferId });
    expect(items.find((item) => item.accountId === loan)).toMatchObject({
      amount: 250_00,
      excluded: true,
    });
  });

  describe('in famiglia', () => {
    const INTESA = { bank: 'Intesa Sanpaolo' };
    const BRUNO_ACCOUNT = {
      uid: 'bruno-uid',
      identification_hash: 'bruno-hash',
      product: 'Conto demo',
      cash_account_type: 'CACC',
    };
    const saveKey = () =>
      call<{ error?: string } | undefined>('PUT', '/bank/app', {
        appId: OWN_APP,
        privateKey: ownKey,
      });
    const meId = async () =>
      (await call<Bootstrap>('GET', '/bootstrap')).body.me.id;

    it('due persone hanno la stessa banca, ognuna con la propria chiave', async () => {
      const first = await account('Conto A', INTESA);
      await connect(first);

      await invite(env.DB, BRUNO);
      who = BRUNO;
      const second = await account('Conto B', {
        ...INTESA,
        ownerId: await meId(),
      });
      // Le chiavi del Worker sono già usate da un'altra persona.
      expect((await state()).bankApp).toBeNull();
      const refused = await call<{ error: string }>('POST', '/bank/connect', {
        accountId: second,
      });
      expect(refused.body.error).toMatch(/carica la tua chiave/);

      expect((await saveKey()).status).toBe(204);
      expect((await state()).bankApp).toBe('own');
      consent = [BRUNO_ACCOUNT];
      rowsByUid = {
        'conto-uid': [tx('a', ago(1), -5_00, 'UNO')],
        'bruno-uid': [tx('a', ago(1), -7_00, 'DUE')],
      };
      calls.length = 0;
      expect((await connect(second)).location).toBe('/conti?banca=collegata');
      await runDaily(env);

      const { connections, bankAccounts } = await state();
      expect(connections).toHaveLength(2);
      expect(bankAccounts.map((item) => [item.id, item.accountId])).toEqual(
        expect.arrayContaining([
          ['conto-hash', first],
          ['bruno-hash', second],
        ]),
      );
      expect(
        (await all()).map((item) => [item.accountId, item.amount]),
      ).toEqual(
        expect.arrayContaining([
          [first, -5_00],
          [second, -7_00],
        ]),
      );
      // Ogni conto si legge solo con la chiave di chi l'ha collegato.
      const kids = (uid: string) => [
        ...new Set(
          calls
            .filter((item) => item.path.includes(uid))
            .map((item) => item.kid),
        ),
      ];
      expect(kids('conto-uid')).toEqual(['app-demo']);
      expect(kids('bruno-uid')).toEqual([OWN_APP]);

      // Bruno è presente solo per la sua banca: quella di Anna non si legge.
      calls.length = 0;
      expect((await sync()).body.errors).toEqual([]);
      const seen = (uid: string) =>
        calls.filter((item) => item.path.includes(uid)).map((item) => item.psu);
      expect(seen('bruno-uid')).toEqual([PRESENT, PRESENT]);
      expect(seen('conto-uid')).toEqual([]);

      // Solo il titolare rinnova; il rinnovo non crea un secondo accesso.
      const renew = (id: string) =>
        call('POST', '/bank/connect', { connectionId: id });
      const mine = connections.find(
        (item) =>
          item.id ===
          bankAccounts.find((row) => row.id === 'bruno-hash')!.connectionId,
      )!;
      const other = connections.find((item) => item !== mine)!;
      expect((await renew(other.id)).status).toBe(403);
      expect((await renew(mine.id)).status).toBe(200);
      const auth = calls.findLast((item) => item.path === '/auth')!.body as {
        state: string;
      };
      await call('GET', `/bank/callback?code=abc&state=${auth.state}`);
      expect((await state()).connections).toHaveLength(2);

      // La chiave resta finché serve, e un conto altrui non si collega.
      expect((await call('DELETE', '/bank/app')).status).toBe(409);
      who = ANNA;
      expect(
        (await call('POST', '/bank/connect', { accountId: second })).status,
      ).toBe(403);
      // «Aggiorna ora» legge solo le banche di chi preme: le letture degli altri
      // conterebbero nel loro limite. Il lavoro automatico le legge tutte.
      const readers = () =>
        new Set(
          calls
            .splice(0)
            .filter((item) => item.path.startsWith('/accounts/'))
            .map((item) => item.kid),
        );
      readers();
      expect((await sync()).body.errors).toEqual([]);
      expect(readers().size).toBe(1);
      await syncBanks(env);
      expect(readers().size).toBe(2);
      failure = Response.json({}, { status: 429 });
      const { errors } = await syncBanks(env);
      expect(errors).toHaveLength(2);
      expect(new Set(errors.map((item) => item.split(':')[0])).size).toBe(2);
    });

    it('conserva la chiave cifrata e rifiuta un’app non adatta', async () => {
      application.active = false;
      expect((await saveKey()).body?.error).toMatch(/non è ancora attiva/);
      Object.assign(application, { active: true, redirect_urls: [] });
      expect((await saveKey()).body?.error).toMatch(/redirect/);
      application.redirect_urls = [`${ORIGIN}/api/bank/callback`];
      expect((await saveKey()).status).toBe(204);
      const row = await env.DB.prepare('SELECT * FROM bank_apps').first();
      expect(JSON.stringify(row)).not.toContain(ownKey.split('\n')[1]);
      const { body } = await call('GET', '/bootstrap');
      expect(JSON.stringify(body)).not.toContain(row!.private_key);

      // La riga di una persona non vale per un'altra.
      await invite(env.DB, BRUNO);
      who = BRUNO;
      await env.DB.prepare('UPDATE bank_apps SET member_id = ?')
        .bind(await meId())
        .run();
      const id = await account('Conto', INTESA);
      expect(
        (
          await call<{ error: string }>('POST', '/bank/connect', {
            accountId: id,
          })
        ).body.error,
      ).toMatch(/non si legge più/);
      expect((await call('DELETE', '/bank/app')).status).toBe(204);

      const secret = env.EB_KEYS_SECRET;
      delete env.EB_KEYS_SECRET;
      expect((await saveKey()).body?.error).toMatch(/EB_KEYS_SECRET/);
      env.EB_KEYS_SECRET = secret!;
    });

    describe('procedura guidata', () => {
      const TOKEN = 'eyJhbGciOi.eyJzdWIiOi.firma_di-prova';
      const COMMAND = `curl -X POST -H "Authorization: Bearer ${TOKEN}" -H "Content-Type: application/json" -d "{}" https://enablebanking.com/api/applications`;
      let pair: { publicKey: string; privateKey: string };
      beforeAll(async () => {
        pair = {
          publicKey: (await exportSPKI(publicKeys.get(OWN_APP)!)).trim(),
          privateKey: ownKey.trim(),
        };
      });
      const start = () => call('PUT', '/bank/app/draft', pair);
      const register = (command = COMMAND) =>
        call<{ error: string } | undefined>('POST', '/bank/app/register', {
          command,
          email: ANNA,
        });
      const check = (body: object = {}) =>
        call<{ active?: boolean; error?: string }>(
          'POST',
          '/bank/app/check',
          body,
        );

      it('registra, aspetta l’attivazione e poi usa la chiave', async () => {
        expect((await start()).status).toBe(204);
        // Una seconda scheda non sostituisce le chiavi già mostrate.
        const other = { ...pair, publicKey: pair.publicKey.replace('M', 'N') };
        await call('PUT', '/bank/app/draft', other);
        expect((await state()).bankAppDraft).toEqual({
          appId: null,
          publicKey: pair.publicKey,
        });

        expect((await register()).status).toBe(204);
        expect(registered).toEqual([
          {
            token: `Bearer ${TOKEN}`,
            body: expect.objectContaining({
              certificate: pair.publicKey,
              environment: 'PRODUCTION',
              redirect_urls: [`${ORIGIN}/api/bank/callback`],
              gdpr_email: ANNA,
            }),
          },
        ]);
        // Ripetere l'invio non crea una seconda app.
        await register();
        expect(registered).toHaveLength(1);

        application.active = false;
        expect((await check()).body).toEqual({ active: false });
        expect(await state()).toMatchObject({
          bankApp: 'worker',
          bankAppDraft: { appId: OWN_APP },
        });
        const draft = await env.DB.prepare(
          'SELECT * FROM bank_app_drafts',
        ).first();
        expect(JSON.stringify(draft)).not.toContain(ownKey.split('\n')[1]);
        expect(JSON.stringify(draft)).not.toContain(TOKEN);

        application.active = true;
        expect((await check()).body).toEqual({ active: true });
        expect(await state()).toMatchObject({
          bankApp: 'own',
          bankAppDraft: null,
        });
        // Il conto creato per il collegamento prende il saldo della banca.
        const id = await account('Nuovo', INTESA);
        bankRows = [tx('a', ago(1), -5_00, 'UNO')];
        await connect(id);
        expect(calls.at(-1)!.kid).toBe(OWN_APP);
        const { accounts } = (await call<Bootstrap>('GET', '/bootstrap')).body;
        expect(accounts.find((item) => item.id === id)).toMatchObject({
          balance: 123_45,
          openingBalance: 128_45,
        });
      });

      it('accetta l’app registrata a mano e spiega gli errori', async () => {
        expect((await check()).body.error).toMatch(/ricomincia/);
        await start();
        expect((await register('curl senza codice')).status).toBe(400);
        panel = () => Response.json({}, { status: 401 });
        expect((await register()).body!.error).toMatch(/scaduto/);
        panel = () => Response.json({ error: {} }, { status: 400 });
        expect((await register()).body!.error).toMatch(/A mano/);
        expect((await state()).bankAppDraft!.appId).toBeNull();

        expect((await check({ appId: 'x' })).status).toBe(400);
        application.redirect_urls = [];
        expect((await check({ appId: OWN_APP })).body.error).toMatch(
          /redirect/,
        );
        application.redirect_urls = [`${ORIGIN}/api/bank/callback`];
        expect((await check({ appId: OWN_APP })).body.active).toBe(true);
      });

      it('con una chiave nuova chiede di rinnovare le banche', async () => {
        await saveKey();
        await connect(await account('Conto', INTESA));
        // La stessa chiave, caricata di nuovo, non cambia nulla.
        await saveKey();
        expect((await state()).connections[0]!.lastError).toBeNull();

        const NEW_APP = '99999999-2222-4333-8444-555555555555';
        publicKeys.set(NEW_APP, publicKeys.get(OWN_APP)!);
        await start();
        await check({ appId: NEW_APP });
        const [login] = (await state()).connections;
        expect(login!.lastError).toMatch(/Rinnova/);
        await call('POST', '/bank/connect', { connectionId: login!.id });
        expect(calls.at(-1)!.kid).toBe(NEW_APP);
      });
    });

    it('un conto cointestato resta a chi l’ha collegato per primo', async () => {
      const joint = await account('Cointestato', INTESA);
      await connect(joint);
      await invite(env.DB, BRUNO);
      who = BRUNO;
      await saveKey();
      const mine = await account('Conto B', INTESA);
      consent = [BANK_ACCOUNTS[0]!];
      expect(decodeURIComponent((await connect(mine)).location!)).toMatch(
        /già\+collegati/,
      );
      consent = [BANK_ACCOUNTS[0]!, BRUNO_ACCOUNT];
      await connect(mine);
      expect(
        Object.fromEntries(
          (await state()).bankAccounts.map((item) => [item.id, item.accountId]),
        ),
      ).toMatchObject({ 'conto-hash': joint, 'bruno-hash': mine });
    });

    it('una persona usa più banche, anche fuori dalle tre previste', async () => {
      await connect(await account('Conto A', INTESA));
      expect((await call('GET', '/bank/list')).body).toEqual([
        'Banca 24 Demo',
        'Intesa Sanpaolo',
      ]);
      const other = await account('Conto C', { bank: 'Banca 24 Demo' });
      consent = [BRUNO_ACCOUNT];
      await connect(other);
      expect((await state()).connections.map((item) => item.bank)).toEqual([
        'Banca 24 Demo',
        'Intesa Sanpaolo',
      ]);
      const { accounts } = (await call<Bootstrap>('GET', '/bootstrap')).body;
      expect(accounts.find((item) => item.id === other)!.bank).toBe(
        'Banca 24 Demo',
      );
      // Un conto di Cash non riceve i movimenti di due conti della banca.
      expect(
        (await call('PUT', '/bank/accounts/conto-hash', { accountId: other }))
          .status,
      ).toBe(409);
    });

    it('assegna l’addebito alla carta giusta, e nel dubbio lo esclude', async () => {
      const id = await account('Conto', INTESA);
      const on = { kind: 'card', debitAccountId: id };
      const gold = await account('Carta oro', on);
      const blue = await account('Carta blu', on);
      for (const [accountId, amount] of [
        [gold, -60_00],
        [blue, -40_00],
      ] as const)
        await call('POST', '/transactions', { ...SPENT, accountId, amount });
      const settle = (ref: string, days: number, digits: string) =>
        tx(
          ref,
          ago(days),
          -100_00,
          `Addebito Saldo E/c Carta Di Credito Carta N. 1234 XXXX XXXX XX${digits}`,
        );
      rowsByUid = { 'conto-uid': [settle('s1', 9, '11')] };
      await connect(id);
      const unsure = (await all()).find((item) => item.accountId === id);
      expect(unsure).toMatchObject({ transferId: null, excluded: true });

      // Chi collega a mano il primo addebito insegna le cifre della carta.
      await env.DB.batch([
        env.DB.prepare(
          "UPDATE transactions SET transfer_id = 't', excluded = 0 WHERE id = ?",
        ).bind(unsure!.id),
        env.DB.prepare(
          `INSERT INTO transactions (id, date, description, amount, account_id,
              created_by, transfer_id)
            SELECT 'lato-carta', date, description, -amount, ?, created_by, 't'
              FROM transactions WHERE id = ?`,
        ).bind(gold, unsure!.id),
      ]);
      rowsByUid = {
        'conto-uid': [settle('s2', 2, '11'), settle('s3', 1, '22')],
      };
      await sync();
      const items = await all();
      const side = (date: string) =>
        items.find((item) => item.date === date && item.amount > 0)?.accountId;
      expect(side(ago(2))).toBe(gold);
      expect(side(ago(1))).toBe(blue);
    });

    it('alla prima lettura prende sempre il saldo della banca', async () => {
      const opening = async (id: string) =>
        (await call<Bootstrap>('GET', '/bootstrap')).body.accounts.find(
          (item) => item.id === id,
        )!;
      const byHand = async (accountId: string, amount: number) => {
        const row = { ...importRow(accountId, { amount }) };
        Reflect.deleteProperty(row, 'transferId');
        expect((await call('POST', '/transactions', row)).status).toBe(201);
      };
      // Un movimento inserito a mano non deve impedirlo.
      const empty = await account('Conto A', INTESA);
      await byHand(empty, 20_00);
      rowsByUid = {
        'conto-uid': [tx('a', ago(1), -5_00, 'UNO')],
        'carta-uid': [],
        'bruno-uid': [tx('b', ago(1), -5_00, 'DUE')],
      };
      await connect(empty);
      expect(await opening(empty)).toMatchObject({ balance: 123_45 });
      const card = await account('Carta', { kind: 'card' });
      await call('PUT', '/bank/accounts/carta-hash', { accountId: card });
      const written = await account('Conto B', {
        ...INTESA,
        openingBalance: 50_00,
      });
      consent = [BRUNO_ACCOUNT];
      await connect(written);
      expect(await opening(written)).toMatchObject({ balance: 123_45 });
      expect(await opening(card)).toMatchObject({ openingBalance: 0 });
      // Dopo la prima lettura Cash non nasconde più una differenza.
      await byHand(empty, -1_00);
      await sync();
      expect(await opening(empty)).toMatchObject({ balance: 122_45 });
    });

    it('un bonifico fra conti della famiglia non è una spesa', async () => {
      const first = await account('Conto A', INTESA);
      const second = await account('Conto B', INTESA);
      rowsByUid = {
        'conto-uid': [tx('a', ago(2), -50_00, 'Giroconto disposto a B')],
        'bruno-uid': [tx('b', ago(1), 50_00, 'Giroconto ricevuto da A')],
      };
      consent = [BANK_ACCOUNTS[0]!];
      await connect(first);
      consent = [BRUNO_ACCOUNT];
      await connect(second);
      const [into, out] = await all();
      expect(into!.transferId).toBeTruthy();
      expect(into!.transferId).toBe(out!.transferId);
    });
  });

  it('non accetta un ritorno sconosciuto o già usato', async () => {
    const id = await account('Conto', { bank: 'Intesa Sanpaolo' });
    expect(
      (await call('GET', '/bank/callback?code=abc&state=finto')).location,
    ).toMatch(/^\/conti\?errore=/);
    await connect(id);
    const { state: used } = calls.find((item) => item.path === '/auth')!
      .body as { state: string };
    expect(
      (await call('GET', `/bank/callback?code=abc&state=${used}`)).location,
    ).toMatch(/^\/conti\?errore=/);
    expect(calls.filter((item) => item.path === '/sessions')).toHaveLength(1);
  });

  it('dà la categoria già usata alla commissione di un addebito PayPal', async () => {
    const id = await account('Conto', { bank: 'Intesa Sanpaolo' });
    await importRows([
      importRow(id, {
        date: ago(9),
        description: 'Commissione addebito PayPal',
        amount: -80,
        categoryId: 'tasse',
      }),
    ]);
    bankRows = [
      tx(
        'c1',
        ago(1),
        -80,
        'COMM/SP ADUE COD DISP.: 0123456789012345 NOME: PayPal Europe S.a.r.l. et Cie S.C.A MANDATO: X1',
      ),
    ];
    await connect(id);
    expect((await all()).find((item) => item.date === ago(1))).toMatchObject({
      description: 'Commissione addebito PayPal',
      categoryId: 'tasse',
    });
  });

  it('spiega gli errori e riprende dopo, scollega senza perdere movimenti', async () => {
    const id = await account('Conto', { bank: 'Intesa Sanpaolo' });
    bankRows = [tx('r1', ago(1), -5_00, 'UNO')];
    await connect(id);
    failure = Response.json({ error: 'EXPIRED_SESSION' }, { status: 401 });
    expect((await sync()).body.errors[0]).toMatch(/scaduta o revocata/);
    expect((await state()).connections[0]!.lastError).toMatch(/rinnovala/);
    failure = Response.json({}, { status: 429 });
    expect((await sync()).body.errors[0]).toMatch(/limite di letture/);
    failure = undefined;
    expect((await sync()).body.errors).toEqual([]);
    expect((await state()).connections[0]!.lastError).toBeNull();
    expect(
      (
        await call(
          'DELETE',
          `/bank/connections/${(await state()).connections[0]!.id}`,
        )
      ).status,
    ).toBe(204);
    expect((await state()).bankAccounts).toEqual([]);
    expect(await all()).toHaveLength(1);
  });

  it('senza il titolare fa una sola richiesta per conto, e segue il saldo', async () => {
    const id = await account('Conto', { bank: 'Intesa Sanpaolo' });
    rowsByUid = { 'conto-uid': [tx('a', ago(5), -5_00, 'UNO')] };
    await connect(id);
    const reads = async (read: () => Promise<unknown>) => {
      calls.length = 0;
      await read();
      return calls
        .filter((item) => item.path.startsWith('/accounts/'))
        .map((item) => item.path.split('/')[3]!.split('?')[0]);
    };
    const row = async () =>
      (await state()).bankAccounts.find((item) => item.accountId === id)!;

    // Mattina: i movimenti della notte, con il saldo che ne segue.
    rowsByUid['conto-uid']!.push(tx('b', today, -3_45, 'DUE'));
    bankBalance = 120_00;
    expect(await reads(() => runDaily(env))).toEqual(['transactions']);
    expect(await row()).toMatchObject({ balance: 120_00 });
    expect(await balances()).toEqual({ Conto: 120_00 });

    // Poi basta il saldo, finché non cambia.
    expect(await reads(() => syncBanks(env))).toEqual(['balances']);
    expect(await reads(() => syncBanks(env))).toEqual(['balances']);
    bankBalance = 110_00;
    rowsByUid['conto-uid']!.push(tx('c', today, -10_00, 'TRE'));
    expect(await reads(() => syncBanks(env))).toEqual([
      'balances',
      'transactions',
    ]);
    expect(await row()).toMatchObject({ balance: 110_00 });
    expect(await balances()).toEqual({ Conto: 110_00 });

    // Un limite raggiunto non è un errore, se l'ultima lettura è recente, e un
    // saldo nuovo senza i suoi movimenti non si mostra.
    bankBalance = 100_00;
    rateLimited = '/transactions';
    await syncBanks(env);
    expect((await state()).connections[0]!.lastError).toBeNull();
    expect(await row()).toMatchObject({ balance: 110_00 });
    await env.DB.prepare(
      "UPDATE bank_logins SET last_sync_at = datetime('now', '-2 days')",
    ).run();
    await syncBanks(env);
    expect((await state()).connections[0]!.lastError).toMatch(/limite/);

    // Alla lettura dopo torna tutto a posto.
    rateLimited = '';
    rowsByUid['conto-uid']!.push(tx('d', today, -10_00, 'QUATTRO'));
    await syncBanks(env);
    expect((await state()).connections[0]!.lastError).toBeNull();
    expect(await balances()).toEqual({ Conto: 100_00 });
  });

  it('dice alla banca che la persona è presente solo quando lo è', async () => {
    const id = await account('Conto', { bank: 'Intesa Sanpaolo' });
    bankRows = [tx('r1', ago(1), -5_00, 'UNO'), tx('r2', ago(1), -6_00, 'DUE')];
    const reads = () =>
      calls.splice(0).filter((item) => item.path.startsWith('/accounts/'));
    await connect(id);
    expect(reads().map((item) => item.psu)).toEqual([
      PRESENT,
      PRESENT,
      PRESENT,
    ]);
    expect((await state()).dailyAt).toBeNull();
    await runDaily(env);
    expect(reads().map((item) => item.psu)).toEqual([{}, {}]);
    // Il lavoro è arrivato in fondo: la Panoramica sa quando.
    expect((await state()).dailyAt).toMatch(/^\d{4}-\d{2}-\d{2} /);

    // O tutti gli header o nessuno: un solo tentativo in più, poi senza.
    picky = true;
    expect((await sync()).body.errors).toEqual([]);
    expect(reads().map((item) => item.psu)).toEqual([PRESENT, {}, {}, {}]);
    expect(await all()).toHaveLength(2);
  });

  it('il lavoro giornaliero aggiorna il valore del titolo', async () => {
    const id = await account('BTP', {
      kind: 'investment',
      isin: 'it0001234567',
      nominal: 2_000_00,
    });
    await call('POST', '/transactions', {
      date: today,
      description: 'Prova',
      amount: 10_00,
      accountId: id,
      categoryId: null,
      paidBy: null,
      notes: '',
      excluded: true,
    });
    await runDaily(env);
    const { accounts } = (await call<Bootstrap>('GET', '/bootstrap')).body;
    expect(accounts[0]).toMatchObject({
      isin: 'IT0001234567',
      balance: 1425_00,
    });
    expect(accounts[0]!.quotedAt).toBeTruthy();

    // Il valore del giorno resta, e una seconda lettura non lo raddoppia.
    await sync();
    const values = async () =>
      (await call<Wealth>('GET', '/wealth')).body.values.map(
        ({ date, amount, price, source }) => [date, amount, price, source],
      );
    const read = [today, 1425_00, 71.25, 'quote'];
    expect(await values()).toEqual([read]);

    // I valori passati usano il nominale di allora e non toccano quelli letti.
    const save = (path: string, body: unknown) =>
      call('PUT', `/accounts/${id}/${path}`, body);
    const purchase = { date: ago(5), nominal: 500_00, amount: 400_00 };
    await save('investment', { purchases: [purchase], incomeMatch: 'Demo' });
    const rows = [
      { date: ago(9), value: 60.5 },
      { date: ago(2), value: 70 },
      { date: today, value: 1 },
    ];
    expect((await save('past-values', { rows })).status).toBe(204);
    expect(await values()).toEqual([
      [ago(9), 907_50, 60.5, 'past'],
      [ago(2), 1400_00, 70, 'past'],
      read,
    ]);
    await save('past-values', { rows: [] });
    expect(await values()).toEqual([read]);
    const { purchases } = (await call<Wealth>('GET', '/wealth')).body;
    expect(purchases).toEqual([{ accountId: id, ...purchase }]);
    expect((await call('DELETE', `/accounts/${id}`)).status).toBe(409);
  });

  it('tiene lo storico di un investimento aggiornato a mano', async () => {
    const extra = { kind: 'investment', openingBalance: 300_00 };
    const id = await account('Fondo', extra);
    const values = async () =>
      (await call<Wealth>('GET', '/wealth')).body.values;
    expect(await values()).toMatchObject([{ date: today, amount: 300_00 }]);
    await call('PUT', `/accounts/${id}`, {
      name: 'Fondo',
      bank: null,
      ownerId: null,
      archived: false,
      kind: 'investment',
      balance: 310_00,
    });
    expect(await values()).toMatchObject([{ date: today, amount: 310_00 }]);
    const rows = [{ date: ago(30), value: 250.5 }];
    await call('PUT', `/accounts/${id}/past-values`, { rows });
    expect(await values()).toMatchObject([
      { date: ago(30), amount: 250_50, price: null, source: 'past' },
      { amount: 310_00, source: 'manual' },
    ]);
    const bank = await account('Conto');
    expect(
      (await call('PUT', `/accounts/${bank}/past-values`, { rows })).status,
    ).toBe(404);
    expect((await call('DELETE', `/accounts/${id}`)).status).toBe(204);
    expect(await values()).toEqual([]);
  });

  describe('posta', () => {
    const mail = (
      from: string,
      html: string,
      auth = `mx.cloudflare.net; spf=pass; dkim=pass; dmarc=pass header.from=${from.split('@')[1]} policy.dmarc=reject`,
    ) =>
      [
        `Authentication-Results: ${auth}`,
        'Authentication-Results: mx.cloudflare.net; dmarc=pass',
        `From: Demo <${from}>`,
        'Subject: Demo',
        'MIME-Version: 1.0',
        'Content-Type: text/html; charset=utf-8',
        'Content-Transfer-Encoding: base64',
        '',
        Buffer.from(html).toString('base64'),
      ].join('\r\n');
    const send = async (raw: string, to = env.PAYPAL_INBOX!) => {
      const setReject = vi.fn();
      await receive(
        {
          to,
          raw: new Response(raw).body!,
          rawSize: raw.length,
          setReject,
        } as unknown as Parameters<typeof receive>[0],
        env,
      );
      return setReject.mock.calls.length > 0;
    };

    it('dà nome e categoria all’addebito, prima o dopo la ricevuta', async () => {
      const id = await account('Conto');
      const debit = (days: number, amount: number) =>
        importRow(id, {
          date: ago(days),
          amount,
          description: 'Addebito diretto PayPal Europe',
          categoryId: null,
          notes: 'COD. DISP. 1',
        });
      await importRows([
        importRow(id, {
          date: ago(40),
          description: 'Negozio (PayPal)',
          categoryId: 'casa',
        }),
        debit(1, -7_99),
      ]);
      const month = 'gen feb mar apr mag giu lug ago set ott nov dic'.split(
        ' ',
      )[Number(ago(2).slice(5, 7)) - 1];
      const date = `${Number(ago(2).slice(8))} ${month} ${ago(2).slice(0, 4)}`;
      const receipt = (amount: string, code: string) =>
        mail(
          'assistenza@paypal.it',
          payment('NEGOZIO SPA', amount, date, code),
        );
      expect(await send(receipt('7,99', 'AAAAAAAAAAAA1'))).toBe(false);
      await send(receipt('7,99', 'AAAAAAAAAAAA1'));
      expect((await all())[0]).toMatchObject({
        description: 'NEGOZIO SPA (PayPal)',
        categoryId: 'casa',
        notes: 'COD. DISP. 1',
      });
      // Un addebito che non c'è ancora aspetta la lettura successiva.
      await send(receipt('3,00', 'AAAAAAAAAAAA2'));
      await importRows([debit(0, -3_00)]);
      await sync();
      expect((await all())[0]).toMatchObject({
        amount: -3_00,
        description: 'NEGOZIO SPA (PayPal)',
      });
      expect((await state()).lastReceiptAt).toBeTruthy();
    });

    it('segnala una ricevuta che non sa leggere, non gli altri messaggi', async () => {
      // Una pubblicità di PayPal non è una ricevuta.
      await send(mail('assistenza@paypal.it', '<p>Scopri le offerte</p>'));
      expect((await state()).receiptUnreadAt).toBeNull();
      // Ha l'aria di una ricevuta, ma il testo è cambiato.
      await send(
        mail(
          'assistenza@paypal.it',
          '<p>Pagamento inviato a Demo</p><p>Conto corrente ••1234</p><p>Codice transazione: AAAAAAAAAAAA9</p>',
        ),
      );
      expect((await state()).receiptUnreadAt).toMatch(/^\d{4}-\d{2}-\d{2} /);
      expect(await all()).toEqual([]);
    });

    it('rifiuta indirizzi e mittenti non verificati', async () => {
      const body = payment('Demo', '5,00', '1 gen 2026', 'AAAAAAAAAAAA3');
      expect(await send(mail('assistenza@paypal.it', body), 'x@y.it')).toBe(
        true,
      );
      expect(
        await send(
          mail(
            'assistenza@paypal.it',
            body,
            'mx.cloudflare.net; spf=pass; dmarc=fail',
          ),
        ),
      ).toBe(true);
      for (const auth of [
        'mx.cloudflare.net; dmarc=pass header.from=male.example',
        'mx.cloudflare.net; spf=pass smtp.mailfrom="; dmarc=pass"; dmarc=fail',
        'mx.male.example; dmarc=pass header.from=paypal.it',
      ])
        expect(await send(mail('assistenza@paypal.it', body, auth))).toBe(true);
      expect(
        await send(
          mail('assistenza@paypal.it', body).replace(
            'Subject:',
            'From: Demo <demo@male.example>\r\nSubject:',
          ),
        ),
      ).toBe(true);
      await send(mail('assistenza@paypal.it.example', body));
      expect((await state()).lastReceiptAt).toBeNull();
    });

    it('mostra la conferma di Gmail solo se porta a Google', async () => {
      const from = 'forwarding-noreply@google.com';
      await send(mail(from, '<p>https://male.example/mail/vf-1</p>'));
      expect((await state()).forwardingConfirmation).toBeNull();
      const link = 'https://mail-settings.google.com/mail/vf-demo-1';
      await send(mail(from, `<p>Conferma: ${link}</p>`));
      expect((await state()).forwardingConfirmation).toBe(link);
    });
  });
});
