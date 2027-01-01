import { exportPKCS8, generateKeyPair, jwtVerify } from 'jose';
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import { readableDescription } from '../src/domain/bank-text';
import { categorizer } from '../src/domain/categorize';
import type { Bootstrap, Transaction } from '../src/domain/model';
import { parsePaypalReceipt } from '../src/domain/paypal';
import { reconcile } from '../src/domain/reconcile';
import { createApp } from '../worker/app';
import { romeDate, runDaily } from '../worker/automation';
import type { Env } from '../worker/env';
import { receive } from '../worker/inbox';
import { shiftDays } from '../src/domain/dates';
import { ORIGIN, testEnv } from './helpers';

const today = romeDate();
const ago = (days: number) => shiftDays(today, -days);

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
  let publicKey: CryptoKey;
  const app = createApp(async () => 'anna@example.com');
  const calls: { method: string; path: string; body: unknown }[] = [];
  let bankRows: unknown[] = [];
  let failure: Response | undefined;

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
        headers: { Origin: ORIGIN, 'Content-Type': 'application/json' },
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
  const sync = () =>
    call<{ added: number; errors: string[] }>('POST', '/bank/sync', {});

  async function connect(accountId: string) {
    const started = await call<{ url: string }>('POST', '/bank/connect', {
      accountId,
    });
    expect(started.body).toEqual({ url: 'https://banca.example/consenso' });
    const auth = calls.find((item) => item.path === '/auth')!.body as {
      state: string;
      redirect_url: string;
    };
    expect(auth.redirect_url).toBe(`${ORIGIN}/api/bank/callback`);
    return call('GET', `/bank/callback?code=abc&state=${auth.state}`);
  }

  beforeAll(async () => {
    ({ env, dispose } = await testEnv());
    const keys = await generateKeyPair('RS256', { extractable: true });
    publicKey = keys.publicKey;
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
      expect(url.hostname).toBe('api.enablebanking.com');
      const token = new Headers(init?.headers).get('Authorization')!.slice(7);
      const { protectedHeader } = await jwtVerify(token, publicKey, {
        issuer: 'enablebanking.com',
        audience: 'api.enablebanking.com',
      });
      expect(protectedHeader.kid).toBe('app-demo');
      calls.push({
        method: init?.method ?? 'GET',
        path: url.pathname + url.search,
        body: init?.body ? JSON.parse(String(init.body)) : undefined,
      });
      if (failure) return failure.clone();
      if (url.pathname === '/aspsps')
        return Response.json({
          aspsps: [
            {
              name: 'Intesa Sanpaolo',
              country: 'IT',
              maximum_consent_validity: 15_552_000,
            },
          ],
        });
      if (url.pathname === '/auth')
        return Response.json({ url: 'https://banca.example/consenso' });
      if (url.pathname === '/sessions')
        return Response.json({
          session_id: 'sessione',
          accounts: [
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
          ],
        });
      if (url.pathname.endsWith('/balances'))
        return Response.json({
          balances: [
            {
              balance_type: 'CLBD',
              balance_amount: { currency: 'EUR', amount: '123.45' },
              reference_date: today,
            },
          ],
        });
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
    await env.DB.batch(
      [
        'paypal_receipts',
        'settings',
        'bank_accounts',
        'bank_connections',
        'bank_authorizations',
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
    expect(items).toHaveLength(5);
    const [from] = items.filter((item) => item.amount === -300_00);
    const [to] = items.filter((item) => item.accountId === card);
    expect(from!.transferId).toBeTruthy();
    expect(to).toMatchObject({ amount: 300_00, transferId: from!.transferId });
    expect(items.find((item) => item.accountId === loan)).toMatchObject({
      amount: 250_00,
      excluded: true,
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
          `/bank/connections/${encodeURIComponent('Intesa Sanpaolo')}`,
        )
      ).status,
    ).toBe(204);
    expect((await state()).bankAccounts).toEqual([]);
    expect(await all()).toHaveLength(1);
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
