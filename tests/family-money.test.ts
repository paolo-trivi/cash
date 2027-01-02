import { exportPKCS8, generateKeyPair } from 'jose';
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import { shiftDays } from '../src/domain/dates';
import type { Bootstrap, Transaction } from '../src/domain/model';
import { countedTransactions, totals } from '../src/domain/summary';
import { createApp } from '../worker/app';
import { matchReceipts, romeDate } from '../worker/automation';
import type { Env } from '../worker/env';
import { settleFamily } from '../worker/family-money';
import { breaking, meanwhile, ORIGIN, testEnv } from './helpers';

/**
 * Il denaro che gira in famiglia non deve mai contare due volte né sparire,
 * qualunque sia l'ordine in cui conti, carte e file arrivano in Cash.
 */
const today = romeDate();
const ago = (days: number) => shiftDays(today, -days);

describe('soldi che girano in famiglia', () => {
  let env: Env;
  let dispose: () => Promise<void>;
  const ANNA = 'anna@example.com';
  const app = createApp(async () => ANNA);
  const LOGIN = 'accesso';
  let rows: Record<string, unknown[]>;
  let balance: Record<string, number>;
  /** I conti per cui la banca risponde con un errore. */
  let broken: Record<string, number>;

  const tx = (
    ref: string | null,
    days: number,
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
    booking_date: ago(days),
    remittance_information: [text],
    ...extra,
  });
  const call = async <T = { error: string }>(
    method: string,
    path: string,
    body?: unknown,
  ) => {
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
      body: (text ? JSON.parse(text) : undefined) as T,
    };
  };
  const boot = async () => (await call<Bootstrap>('GET', '/bootstrap')).body;
  const account = async (name: string, extra = {}) =>
    (
      await call<{ id: string }>('POST', '/accounts', {
        name,
        kind: 'bank',
        bank: 'Intesa Sanpaolo',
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
  /** Entrate e uscite della famiglia, come le mostra la panoramica. */
  const family = async () => {
    const { categories } = await boot();
    const { income, expense } = totals(
      countedTransactions(await all(), categories),
      categories,
    );
    return { income, expense };
  };
  const sync = async () =>
    (await call<{ added: number; errors: string[] }>('POST', '/bank/sync', {}))
      .body;
  /** Un conto già autorizzato, come dopo il consenso della banca. */
  const link = async (
    accountId: string,
    holder = '',
    kind = 'CACC',
    memberId?: string,
  ) => {
    const me = memberId ?? (await boot()).me.id;
    await env.DB.batch([
      env.DB.prepare(
        `INSERT INTO bank_logins (id, bank, member_id, session_id, valid_until)
          VALUES (?1, 'Intesa Sanpaolo', ?2, 's', '2999-01-01')
          ON CONFLICT DO NOTHING`,
      ).bind(LOGIN + me, me),
      env.DB.prepare(
        `INSERT INTO bank_login_accounts
          (id, login_id, uid, name, kind, account_id, holder)
          VALUES (?1, ?2, ?1, 'Conto', ?4, ?1, nullif(?3, ''))`,
      ).bind(accountId, LOGIN + me, holder, kind),
    ]);
  };
  const importRows = (
    accountId: string,
    list: [days: number, amount: number, description: string][],
  ) =>
    call<{ added: number; present: number; error: string }>(
      'POST',
      '/imports',
      {
        fileName: 'demo.xlsx',
        coverage: null,
        rows: list.map(([days, amount, description]) => ({
          accountId,
          date: ago(days),
          description,
          amount,
          categoryId: null,
          paidBy: null,
          notes: '',
          excluded: false,
          transferId: null,
        })),
      },
    );
  const manual = (accountId: string, days: number, amount: number) => ({
    date: ago(days),
    description: 'A mano',
    amount,
    accountId,
    categoryId: null,
    paidBy: null,
    notes: '',
    excluded: false,
  });

  beforeAll(async () => {
    ({ env, dispose } = await testEnv());
    const { privateKey } = await generateKeyPair('RS256', {
      extractable: true,
    });
    env.EB_PRIVATE_KEY = await exportPKCS8(privateKey);
    env.EB_APP_ID = 'app-demo';
    vi.stubGlobal('fetch', async (input: string | URL) => {
      const [, , uid, what] = new URL(String(input)).pathname.split('/');
      if (broken[uid!])
        return Response.json(
          { error: 'ASPSP_ERROR' },
          { status: broken[uid!] },
        );
      return Response.json(
        what === 'balances'
          ? {
              balances:
                balance[uid!] === undefined
                  ? []
                  : [
                      {
                        balance_type: 'CLBD',
                        balance_amount: {
                          currency: 'EUR',
                          amount: (balance[uid!]! / 100).toFixed(2),
                        },
                      },
                    ],
            }
          : { transactions: rows[uid!] ?? [] },
      );
    });
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });
  afterAll(async () => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    await dispose();
  });
  beforeEach(async () => {
    rows = {};
    balance = {};
    broken = {};
    await env.DB.batch(
      [
        'paypal_receipts',
        'bank_login_accounts',
        'bank_logins',
        'transactions',
        'account_imports',
        'accounts',
      ]
        .map((table) => env.DB.prepare(`DELETE FROM ${table}`))
        // Resta solo chi è entrato: i nomi di famiglia decidono i giroconti.
        .concat(
          env.DB.prepare(
            "DELETE FROM members WHERE email LIKE 'senza-accesso:%'",
          ),
        ),
    );
  });

  const TO_B = 'Trasferimento denaro Verso BRUNO BIANCHI data 01.01';
  const FROM_A = 'ACCREDITO Da ANNA ROSSI data: 01.01';
  const A = 'ROSSI ANNA';
  const B = 'BIANCHI BRUNO';
  const couple = async () => {
    const a = await account('Conto A');
    const b = await account('Conto B');
    await link(a, A);
    await link(b, B);
    return { a, b };
  };
  const NOTHING = { income: 0, expense: 0 };

  describe('trasferimenti', () => {
    it('due invii uguali negli stessi giorni', async () => {
      const { a, b } = await couple();
      rows = {
        [a]: [tx('1', 3, -50_00, TO_B), tx('2', 2, -50_00, TO_B)],
        [b]: [tx('1', 3, 50_00, FROM_A), tx('2', 2, 50_00, FROM_A)],
      };
      await sync();
      expect(await family()).toEqual(NOTHING);
    });
    it('un bonifico che arriva cinque giorni dopo', async () => {
      const { a, b } = await couple();
      rows = {
        [a]: [tx('1', 6, -50_00, TO_B)],
        [b]: [tx('1', 1, 50_00, FROM_A)],
      };
      await sync();
      expect(await family()).toEqual(NOTHING);
    });
    it('un testo che Cash non conosce, ma con il nome', async () => {
      const { a, b } = await couple();
      rows = {
        [a]: [tx('1', 2, -50_00, 'SEPA Credit Transfer to Bruno Bianchi')],
        [b]: [tx('1', 2, 50_00, 'SCT from ANNA ROSSI')],
      };
      await sync();
      expect(await family()).toEqual(NOTHING);
    });
    it('l’IBAN dell’altro conto basta, senza nomi', async () => {
      const { a, b } = await couple();
      const iban = 'XX00DEMO0000000000000000001';
      await env.DB.prepare(
        'UPDATE bank_login_accounts SET iban = ?, holder = NULL WHERE id = ?',
      )
        .bind(iban, b)
        .run();
      rows = {
        [a]: [tx('1', 6, -50_00, 'SCT', { creditor_account: { iban } })],
        [b]: [tx('1', 2, 50_00, 'SCT')],
      };
      await sync();
      expect(await family()).toEqual(NOTHING);
    });
    it('non unisce una spesa e un regalo di altri, solo perché uguali', async () => {
      const { a, b } = await couple();
      rows = {
        [a]: [
          tx(
            '1',
            2,
            -50_00,
            'Bonifico da voi disposto a favore di Carlo Verdi',
          ),
        ],
        [b]: [tx('1', 1, 50_00, 'Bonifico disposto da ELENA NERI')],
      };
      await sync();
      expect(await family()).toEqual({ income: 50_00, expense: 50_00 });
    });
    const person = (name: string) =>
      call('POST', '/members', { name, accountIds: [] });
    const BOTH = { income: 500_00, expense: 500_00 };
    const FREE_OUT = 'BONIFICO SEPA MARIO ROSSI IDRAULICA FATTURA 12';
    const FREE_IN = 'BONIFICO SEPA MARIA BIANCHI REGALO';
    /** Ogni riga con quella a cui è proposta. */
    const hints = async () =>
      Object.fromEntries((await all()).map((item) => [item.id, item.hintId]));
    const proposal = async () => {
      const [out, into] = (await all()).sort((x, y) => x.amount - y.amount);
      return { out: out!, into: into! };
    };
    const pending = async () => (await boot()).transferHints.count;

    it('il secondo conto arriva da un file, con il nome di chi riceve', async () => {
      await person('Bruno Bianchi');
      const a = await account('Conto A');
      const b = await account('Conto B');
      await link(a, A);
      rows = { [a]: [tx('1', 2, -50_00, TO_B)] };
      await sync();
      await importRows(b, [[2, 50_00, 'Bonifico da A']]);
      expect(await family()).toEqual(NOTHING);
      expect(await pending()).toBe(0);
    });
    it('due bonifici di estranei con lo stesso importo restano due movimenti', async () => {
      const a = await account('Conto A');
      const b = await account('Conto B');
      await importRows(a, [
        [3, -500_00, 'Bonifico a favore di Mario Rossi Idraulica fattura 12'],
      ]);
      await importRows(b, [
        [2, 500_00, 'Bonifico ricevuto da Maria Bianchi regalo'],
      ]);
      expect(await family()).toEqual(BOTH);
      expect(Object.values(await hints())).toEqual([null, null]);
      expect(await pending()).toBe(0);
    });
    it.each([
      [
        'un conto collegato e uno da file',
        async () => {
          const a = await account('Conto A');
          const b = await account('Conto B');
          await link(a, A);
          rows = { [a]: [tx('1', 3, -500_00, FREE_OUT)] };
          await sync();
          await importRows(b, [[2, 500_00, FREE_IN]]);
          return { a, b };
        },
      ],
      [
        'due conti collegati',
        async () => {
          const { a, b } = await couple();
          rows = {
            [a]: [tx('1', 3, -500_00, FREE_OUT)],
            [b]: [tx('1', 2, 500_00, FREE_IN)],
          };
          await sync();
          return { a, b };
        },
      ],
    ])('senza una prova non unisce ma propone: %s', async (_name, setup) => {
      const { a, b } = await setup();
      expect(await family()).toEqual(BOTH);
      const { out, into } = await proposal();
      expect(await hints()).toEqual({ [out.id]: into.id, [into.id]: out.id });
      expect([out.hintAccountId, into.hintAccountId]).toEqual([b, a]);
      expect(await boot()).toMatchObject({
        transferHints: { count: 1, latest: out.date },
      });
    });
    const proposed = async () => {
      const { a, b } = await couple();
      rows = {
        [a]: [tx('1', 2, -50_00, 'Bonifico a B')],
        [b]: [tx('1', 2, 50_00, 'Bonifico da A')],
      };
      await sync();
      expect(await pending()).toBe(1);
      return { a, b, ...(await proposal()) };
    };
    const ids = (pair: { out: Transaction; into: Transaction }) => ({
      firstId: pair.out.id,
      secondId: pair.into.id,
    });
    it('una proposta confermata diventa un trasferimento', async () => {
      const pair = await proposed();
      expect(await family()).toEqual({ income: 50_00, expense: 50_00 });
      expect((await call('POST', '/transfers/link', ids(pair))).status).toBe(
        201,
      );
      expect(await family()).toEqual(NOTHING);
      expect(await pending()).toBe(0);
      expect(Object.values(await hints())).toEqual([null, null]);
    });
    it('una proposta rifiutata non torna', async () => {
      const pair = await proposed();
      expect((await call('POST', '/transfers/dismiss', ids(pair))).status).toBe(
        204,
      );
      expect((await call('POST', '/transfers/dismiss', ids(pair))).status).toBe(
        409,
      );
      rows[pair.a]!.push(tx('2', 0, -1_00, 'Bar'));
      await sync();
      expect(await pending()).toBe(0);
      expect((await all()).every((item) => !item.transferId)).toBe(true);
    });
    it('la proposta sparisce se una riga viene esclusa, e torna con lei', async () => {
      const pair = await proposed();
      const exclude = (excluded: boolean) =>
        call('POST', '/transactions/bulk', {
          action: 'excluded',
          ids: [pair.into.id],
          excluded,
        });
      await exclude(true);
      expect(await pending()).toBe(0);
      expect(Object.values(await hints())).toEqual([null, null]);
      await exclude(false);
      expect(await pending()).toBe(1);
    });
    it('la proposta sparisce se una riga viene eliminata', async () => {
      const a = await account('Conto A');
      const b = await account('Conto B');
      await link(a, A);
      rows = { [a]: [tx('1', 3, -500_00, FREE_OUT)] };
      await sync();
      await importRows(b, [[2, 500_00, FREE_IN]]);
      const { out, into } = await proposal();
      expect(await pending()).toBe(1);
      await call('POST', '/transactions/bulk', {
        action: 'delete',
        ids: [into.id],
      });
      expect(await pending()).toBe(0);
      expect(await hints()).toEqual({ [out.id]: null });
      // Alla lettura seguente non resta traccia della proposta.
      await sync();
      expect(
        await env.DB.prepare(
          'SELECT count(*) AS n FROM transactions WHERE transfer_hint IS NOT NULL',
        ).first('n'),
      ).toBe(0);
    });
    it('una proposta aperta non fa nascere un terzo movimento', async () => {
      await person('Bruno');
      const a = await account('Conto A');
      const b = await account('Conto B');
      const c = await account('Conto C');
      await link(a, A);
      rows = { [a]: [tx('1', 9, -50_00, TO_B)] };
      await sync();
      const [first] = await all();
      // Cash impara che «Bruno Bianchi» è il conto B.
      await call('POST', '/transfers/from-transaction', {
        transactionId: first!.id,
        accountId: b,
      });
      await importRows(c, [[1, 70_00, 'Bonifico']]);
      rows[a]!.push(tx('2', 1, -70_00, TO_B));
      await sync();
      expect(await pending()).toBe(1);
      expect(await all()).toHaveLength(4);
    });
    it('chi lo segna a mano, con l’altro lato già arrivato, non lo raddoppia', async () => {
      const { a, b } = await couple();
      rows = {
        [a]: [tx('1', 2, -50_00, 'Causale strana')],
        [b]: [tx('1', 1, 50_00, 'Altra causale')],
      };
      await sync();
      const out = (await all()).find((item) => item.amount < 0)!;
      await call('POST', '/transfers/from-transaction', {
        transactionId: out.id,
        accountId: b,
      });
      expect(await all()).toHaveLength(2);
      expect(await family()).toEqual(NOTHING);
    });
    it('un trasferimento scritto a mano dopo la lettura non lo raddoppia', async () => {
      const { a, b } = await couple();
      rows = {
        [a]: [tx('1', 2, -50_00, 'Causale strana')],
        [b]: [tx('1', 1, 50_00, 'Altra causale')],
      };
      await sync();
      await call('POST', '/transfers', {
        date: ago(2),
        description: 'Ad B',
        amount: 50_00,
        fromAccountId: a,
        toAccountId: b,
        notes: '',
      });
      expect(await all()).toHaveLength(2);
      expect(await family()).toEqual(NOTHING);
    });
    it('un lato preso da altri nel frattempo non lascia il trasferimento a metà', async () => {
      const { a, b } = await couple();
      rows = {
        [a]: [tx('1', 2, -50_00, 'Causale strana')],
        [b]: [tx('1', 1, 50_00, 'Altra causale')],
      };
      await sync();
      const out = (await all()).find((item) => item.amount < 0)!;
      const taken = () =>
        env.DB.prepare(
          "UPDATE transactions SET transfer_id = 'altro' WHERE amount > 0",
        ).run();
      const free = () =>
        env.DB.prepare(
          `UPDATE transactions SET transfer_id = NULL
            WHERE transfer_id = 'altro'`,
        ).run();
      const sides = async (id: string) =>
        (await all())
          .filter((item) => item.transferId === id)
          .map((item) => item.amount)
          .sort((x, y) => x - y);

      let restore = meanwhile(env, taken);
      const linked = await call<{ id: string }>(
        'POST',
        '/transfers/from-transaction',
        { transactionId: out.id, accountId: b },
      ).finally(() => restore());
      expect(linked.status).toBe(409);
      expect((await all()).find((item) => item.id === out.id)!.transferId).toBe(
        null,
      );

      await free();
      restore = meanwhile(env, taken);
      const written = await call<{ id: string }>('POST', '/transfers', {
        date: ago(2),
        description: 'Ad B',
        amount: 50_00,
        fromAccountId: a,
        toAccountId: b,
        notes: '',
      }).finally(() => restore());
      expect(written.status).toBe(201);
      expect(await sides(written.body.id)).toEqual([-50_00, 50_00]);
    });
    it('verso un conto non collegato, impara dal primo', async () => {
      const a = await account('Conto A');
      const b = await account('Conto B');
      await link(a, A);
      rows = { [a]: [tx('1', 9, -50_00, TO_B)] };
      await sync();
      const [first] = await all();
      await call('POST', '/transfers/from-transaction', {
        transactionId: first!.id,
        accountId: b,
      });
      rows[a]!.push(tx('2', 1, -70_00, TO_B));
      await sync();
      expect(await family()).toEqual(NOTHING);
      const { accounts } = await boot();
      expect(accounts.find((item) => item.id === b)!.balance).toBe(120_00);

      // Quando l'altro conto si collega, i due lati ci sono già.
      await link(b, B);
      rows[b] = [tx('1', 9, 50_00, FROM_A), tx('2', 1, 70_00, FROM_A)];
      await sync();
      expect(await all()).toHaveLength(4);
      expect(await family()).toEqual(NOTHING);
    });
    it('separato a mano, resta separato', async () => {
      const { a, b } = await couple();
      rows = {
        [a]: [tx('1', 2, -50_00, TO_B)],
        [b]: [tx('1', 2, 50_00, FROM_A)],
      };
      await sync();
      const [one] = await all();
      await call('DELETE', `/transfers/${one!.transferId}`);
      rows[a]!.push(tx('2', 0, -1_00, 'Bar'));
      await sync();
      expect((await all()).every((item) => !item.transferId)).toBe(true);
    });
  });

  describe('un trasferimento scritto a mano', () => {
    const transfer = (from: string, to: string, id: string) => ({
      date: ago(1),
      description: 'Ai risparmi',
      amount: 100_00,
      fromAccountId: from,
      toAccountId: to,
      notes: '',
      id,
    });
    type Result = { id: string; linked: { id: string; amount: number }[] };

    it('dice quali movimenti c’erano già', async () => {
      const a = await account('Conto');
      const b = await account('Risparmi', { kind: 'savings', bank: null });
      // Una spesa vera con lo stesso importo, due giorni prima.
      await importRows(a, [[3, -100_00, 'Idraulico Rossi']]);
      const [spesa] = await all();
      const id = crypto.randomUUID();
      const first = await call<Result>(
        'POST',
        '/transfers',
        transfer(a, b, id),
      );
      expect(first.status).toBe(201);
      expect(first.body.linked).toMatchObject([
        { id: spesa!.id, amount: -100_00, description: 'Idraulico Rossi' },
      ]);
      // Ripetuto dopo una risposta persa: la stessa risposta.
      const again = await call<Result>(
        'POST',
        '/transfers',
        transfer(a, b, id),
      );
      expect(again.body).toEqual(first.body);
      expect(await all()).toHaveLength(2);
      expect(await family()).toEqual({ income: 0, expense: 0 });
    });

    it('un movimento che era un’altra cosa torna com’era, e il trasferimento resta', async () => {
      const a = await account('Conto');
      const b = await account('Risparmi', { kind: 'savings', bank: null });
      await importRows(a, [[3, -100_00, 'Idraulico Rossi']]);
      const [spesa] = await all();
      const id = crypto.randomUUID();
      await call('POST', '/transfers', transfer(a, b, id));
      const separate = () =>
        call('POST', `/transfers/${id}/separate`, {
          ids: [spesa!.id],
          date: ago(1),
          description: 'Ai risparmi',
        });
      expect((await separate()).status).toBe(204);
      // Ripeterlo non aggiunge nulla.
      expect((await separate()).status).toBe(204);
      const rows = await all();
      expect(rows).toHaveLength(3);
      expect(rows.find((item) => item.id === spesa!.id)).toMatchObject({
        transferId: null,
        description: 'Idraulico Rossi',
      });
      expect(
        rows
          .filter((item) => item.transferId === id)
          .map((item) => [item.amount, item.description])
          .sort(),
      ).toEqual([
        [-100_00, 'Ai risparmi'],
        [100_00, 'Ai risparmi'],
      ]);
      // La spesa conta di nuovo, il trasferimento no. E non si riunisce da sola.
      expect(await family()).toEqual({ income: 0, expense: 100_00 });
      await sync();
      expect(await family()).toEqual({ income: 0, expense: 100_00 });
      const { accounts } = await boot();
      expect(accounts.map((item) => item.balance)).toEqual([-200_00, 100_00]);
    });

    it('non si separa un movimento di un altro trasferimento', async () => {
      const a = await account('Conto');
      const b = await account('Risparmi', { kind: 'savings', bank: null });
      await importRows(a, [[3, -100_00, 'Idraulico Rossi']]);
      const [spesa] = await all();
      await call('POST', '/transfers', transfer(a, b, crypto.randomUUID()));
      const other = crypto.randomUUID();
      const reply = await call('POST', `/transfers/${other}/separate`, {
        ids: [spesa!.id],
        date: ago(1),
        description: 'Ai risparmi',
      });
      expect(reply.status).toBe(204);
      expect(await all()).toHaveLength(2);
      expect(await family()).toEqual({ income: 0, expense: 0 });
    });
  });

  describe('carte', () => {
    const SETTLEMENT = 'Addebito Saldo E/c Carta Di Credito';
    it('la carta letta prima del conto non riceve due accrediti', async () => {
      const a = await account('Conto');
      const card = await account('Carta', {
        kind: 'card',
        debitAccountId: a,
      });
      await link(card, '', 'CARD');
      rows = {
        [card]: [
          tx('p', 20, -30_00, 'Negozio'),
          tx('s', 2, 30_00, 'Pagamento estratto conto'),
        ],
        [a]: [tx('s', 2, -30_00, SETTLEMENT)],
      };
      await sync();
      await link(a);
      await sync();
      const { accounts } = await boot();
      expect(accounts.find((item) => item.id === card)!.balance).toBe(0);
      expect(await family()).toEqual({ income: 0, expense: 30_00 });
    });
    it('due elaborazioni insieme non raddoppiano l’accredito sulla carta', async () => {
      const a = await account('Conto');
      const card = await account('Carta', { kind: 'card', debitAccountId: a });
      await link(a);
      await link(card, '', 'CARD');
      rows = {
        [card]: [
          tx('p', 20, -30_00, 'Negozio'),
          tx('s', 2, 30_00, 'Pagamento estratto conto'),
        ],
        [a]: [tx('s', 2, -30_00, SETTLEMENT)],
      };
      // Una seconda elaborazione finisce mentre la prima sta per scrivere.
      const restore = meanwhile(
        env,
        () => settleFamily(env.DB),
        'SET transfer_id = ?1, excluded = 0',
      );
      try {
        await sync();
      } finally {
        restore();
      }
      const list = await all();
      expect(list).toHaveLength(3);
      const sides = list.filter((item) => item.transferId);
      expect(sides.map((item) => item.amount).sort()).toEqual([-30_00, 30_00]);
      expect(new Set(sides.map((item) => item.transferId)).size).toBe(1);
      const { accounts } = await boot();
      expect(accounts.find((item) => item.id === card)!.balance).toBe(0);
      expect(await family()).toEqual({ income: 0, expense: 30_00 });
    });
    it('la carta aggiunta dopo non raddoppia le spese già addebitate', async () => {
      const a = await account('Conto');
      await link(a);
      rows = {
        [a]: [
          tx('old', 80, -90_00, SETTLEMENT),
          tx('s', 2, -30_00, SETTLEMENT),
        ],
      };
      await sync();
      // Senza la carta, l'addebito è l'unica traccia di quelle spese.
      expect(await family()).toEqual({ income: 0, expense: 120_00 });
      const card = await account('Carta', {
        kind: 'card',
        debitAccountId: a,
      });
      await link(card, '', 'CARD');
      rows[card] = [tx('p', 31, -30_00, 'Negozio')];
      await sync();
      expect(await family()).toEqual({ income: 0, expense: 120_00 });
    });
    it('trova da sola il conto che paga la carta', async () => {
      const { a } = await couple();
      const card = await account('Carta', { kind: 'card' });
      await link(card, A, 'CARD');
      // Due conti collegati: quello giusto è dello stesso accesso.
      const other = (
        await call<{ id: string }>('POST', '/members', {
          name: `Bruno ${crypto.randomUUID().slice(0, 6)}`,
          accountIds: [],
        })
      ).body.id;
      await env.DB.batch([
        env.DB.prepare(
          `INSERT INTO bank_logins (id, bank, member_id, session_id, valid_until)
            VALUES ('altro', 'Intesa Sanpaolo', ?, 's', '2999-01-01')`,
        ).bind(other),
        env.DB.prepare(
          "UPDATE bank_login_accounts SET login_id = 'altro' WHERE holder = ?",
        ).bind(B),
      ]);
      await call('POST', '/transactions', manual(card, 31, -30_00));
      rows = { [a]: [tx('s', 2, -30_00, SETTLEMENT)] };
      await sync();
      expect(await family()).toEqual({ income: 0, expense: 30_00 });
    });
    it('una carta non si abbina a un conto corrente', async () => {
      const { a, b } = await couple();
      await env.DB.batch([
        env.DB.prepare(
          "UPDATE bank_login_accounts SET account_id = NULL, kind = 'CARD' WHERE id = ?",
        ).bind(a),
        env.DB.prepare(
          'UPDATE bank_login_accounts SET account_id = NULL WHERE id = ?',
        ).bind(b),
      ]);
      const match = (id: string, accountId: string) =>
        call('PUT', `/bank/accounts/${id}`, { accountId });
      expect((await match(a, a)).status).toBe(409);
      expect((await match(b, b)).status).toBe(204);
    });
    it('riconosce l’addebito della carta anche di altre banche', async () => {
      const a = await account('Conto');
      const card = await account('Carta', {
        kind: 'card',
        debitAccountId: a,
      });
      await link(a);
      await call('POST', '/transactions', manual(card, 31, -30_00));
      rows = {
        [a]: [tx('s', 2, -30_00, 'Addebito estratto conto carta di credito')],
      };
      await sync();
      expect(await family()).toEqual({ income: 0, expense: 30_00 });
    });
  });

  describe('letture ripetute', () => {
    it('un conto che la banca non dà non ferma gli altri dello stesso accesso', async () => {
      const a = await account('Conto');
      const b = await account('Risparmi', { kind: 'savings' });
      await link(a);
      await link(b);
      rows = {
        [a]: [tx('1', 1, -5_00, 'Bar Centro')],
        [b]: [tx('2', 1, 40_00, 'Interessi')],
      };
      // L'ordine dei conti non è garantito: si prova in tutti e due i versi.
      for (const [bad, good] of [
        [a, b],
        [b, a],
      ] as const) {
        broken = { [bad]: 500 };
        const { errors } = await sync();
        expect(errors).toHaveLength(1);
        expect((await all()).some((item) => item.accountId === good)).toBe(
          true,
        );
      }
      broken = {};
      expect((await sync()).errors).toEqual([]);
      expect(await all()).toHaveLength(2);
    });
    it('le righe che non si possono importare si contano, non spariscono', async () => {
      const a = await account('Conto');
      await link(a);
      rows = {
        [a]: [
          tx('1', 1, -5_00, 'Bar Centro'),
          // In dollari.
          tx('2', 1, -9_00, 'Hotel New York', {
            transaction_amount: { currency: 'USD', amount: '9.00' },
          }),
          // Senza il verso: non si sa se entra o esce.
          tx('3', 1, 70_00, 'Movimento strano', {
            credit_debit_indicator: 'XXXX',
          }),
          // Senza importo.
          { status: 'BOOK', booking_date: ago(1) },
          // In attesa: non è un movimento, e non manca a nessuno.
          tx('4', 0, -3_00, 'Edicola', { status: 'PDNG' }),
        ],
      };
      await sync();
      expect((await all()).map((item) => item.amount)).toEqual([-5_00]);
      const row = async () =>
        (await boot()).automation.bankAccounts.find(
          (item) => item.accountId === a,
        )!;
      expect((await row()).skipped).toEqual({ currency: 1, sign: 1, shape: 1 });
      // Alla lettura dopo tutto è a posto: l'avviso se ne va.
      rows = { [a]: [tx('1', 1, -5_00, 'Bar Centro')] };
      await sync();
      expect((await row()).skipped).toEqual({});
    });
    it('una prima lettura interrotta non lascia il saldo sbagliato per sempre', async () => {
      const a = await account('Conto', { openingBalance: 999_00 });
      await link(a);
      rows = { [a]: [tx('1', 2, -20_00, 'Bar Centro')] };
      balance = { [a]: 300_00 };
      // Il saldo di partenza si ricava dalla banca solo alla prima lettura.
      const restore = breaking(env, 'SET opening_balance = b.balance');
      try {
        await sync();
      } finally {
        restore();
      }
      await sync();
      const { accounts } = await boot();
      expect(accounts[0]!.balance).toBe(300_00);
      expect(await all()).toHaveLength(1);
    });
    it('la banca cambia i codici: nessun doppione', async () => {
      const a = await account('Conto');
      await link(a);
      rows = { [a]: [tx('x1', 2, -5_00, 'Bar'), tx('x2', 1, -7_00, 'Forno')] };
      await sync();
      rows = { [a]: [tx('y1', 2, -5_00, 'Bar'), tx('y2', 1, -7_00, 'Forno')] };
      await sync();
      expect(await all()).toHaveLength(2);
    });
    it('la banca riassegna i numeri del giorno: nessun movimento perso', async () => {
      const a = await account('Conto');
      await link(a);
      rows = { [a]: [tx('g-1', 0, -5_00, 'Bar')] };
      await sync();
      rows = {
        [a]: [tx('g-1', 0, -7_00, 'Forno'), tx('g-2', 0, -5_00, 'Bar')],
      };
      await sync();
      await sync();
      expect((await all()).map((item) => item.amount).sort()).toEqual([
        -5_00, -7_00,
      ]);
    });
    it('un conto della banca spostato su un altro conto di Cash non si copia', async () => {
      const a = await account('Conto A');
      const b = await account('Conto B');
      await link(a);
      rows = {
        [a]: [1, 2, 3, 4].map((n) => tx(`r${n}`, n, -n * 100, `Spesa ${n}`)),
      };
      await sync();
      await call('PUT', `/bank/accounts/${a}`, { accountId: b });
      await sync();
      expect(await all()).toHaveLength(4);
    });
    it('non si cambia né si elimina ciò che dice la banca', async () => {
      const a = await account('Conto');
      await link(a);
      rows = { [a]: [tx('1', 1, -5_00, 'Bar')] };
      await sync();
      const [row] = await all();
      const edit = (extra: object) =>
        call('PUT', `/transactions/${row!.id}`, {
          ...manual(a, 1, -5_00),
          ...extra,
        });
      expect((await edit({ amount: -6_00 })).status).toBe(409);
      expect((await edit({ description: 'Colazione' })).status).toBe(204);
      const removed = await call('POST', '/transactions/bulk', {
        action: 'delete',
        ids: [row!.id],
      });
      expect(removed.status).toBe(409);
      expect(removed.body.error).toMatch(/escludi/i);
    });
    it('scrivere a mano una spesa già letta non la raddoppia', async () => {
      const a = await account('Conto');
      await link(a);
      rows = { [a]: [tx('1', 1, -5_00, 'Bar')] };
      await sync();
      expect(
        (await call('POST', '/transactions', manual(a, 1, -5_00))).status,
      ).toBe(409);
      expect(await all()).toHaveLength(1);
    });
  });

  describe('scontrini', () => {
    const receipt = (accountId: string, days: number, extra = {}) => ({
      ...manual(accountId, days, -25_96),
      description: 'Conad Centro',
      categoryId: 'spesa',
      notes: 'Cena di sabato',
      ...extra,
    });
    const BANK = 'PAGAMENTO POS CONAD CITTA';
    const pair = async () => {
      const a = await account('Conto');
      const b = await account('Carta', { kind: 'card' });
      await link(a);
      await link(b, '', 'CARD');
      return { a, b };
    };
    it('la banca arriva dopo: resta un solo movimento, con il nome scelto', async () => {
      const a = await account('Conto');
      await link(a);
      await call('POST', '/transactions', receipt(a, 4));
      rows = { [a]: [tx('1', 1, -25_96, BANK)] };
      await sync();
      const list = await all();
      expect(list).toHaveLength(1);
      expect(list[0]).toMatchObject({
        description: 'Conad Centro',
        categoryId: 'spesa',
        synced: true,
      });
    });
    it('segnato sul conto sbagliato: si unisce al movimento vero', async () => {
      const { a, b } = await pair();
      await call('POST', '/transactions', receipt(a, 12));
      rows = { [b]: [tx('1', 11, -25_96, BANK)] };
      await sync();
      const list = await all();
      expect(list).toHaveLength(1);
      expect(list[0]).toMatchObject({
        accountId: b,
        description: 'Conad Centro',
        categoryId: 'spesa',
        synced: true,
      });
      expect(list[0]!.notes).toContain('Cena di sabato');
      await sync();
      expect(await all()).toHaveLength(1);
    });
    it('aspetta che la banca del conto abbia avuto il tempo di portarlo', async () => {
      const { a, b } = await pair();
      await call('POST', '/transactions', receipt(a, 3));
      rows = { [b]: [tx('1', 3, -25_96, BANK)] };
      await sync();
      expect(await all()).toHaveLength(2);
    });
    it('un altro negozio, i contanti e i conti non collegati restano', async () => {
      const { a, b } = await pair();
      const cash = await account('Contanti', { kind: 'cash', bank: null });
      const free = await account('Altra banca', { bank: null });
      await call(
        'POST',
        '/transactions',
        receipt(a, 12, { description: 'Libreria Blu' }),
      );
      await call('POST', '/transactions', receipt(cash, 12));
      await call('POST', '/transactions', receipt(free, 12));
      rows = { [b]: [tx('1', 12, -25_96, BANK)] };
      await sync();
      expect(await all()).toHaveLength(4);
    });
    it('due scontrini uguali e un solo movimento: se ne unisce uno', async () => {
      const { a, b } = await pair();
      await call('POST', '/transactions', receipt(a, 12));
      await call('POST', '/transactions', receipt(a, 12));
      rows = { [b]: [tx('1', 12, -25_96, BANK)] };
      await sync();
      expect(await all()).toHaveLength(2);
    });
  });

  describe('file e automatico insieme', () => {
    it('la banca che riconosce una spesa non ne blocca il salvataggio ripetuto', async () => {
      const a = await account('Conto');
      await link(a);
      const body = { ...manual(a, 1, -5_00), id: crypto.randomUUID() };
      expect((await call('POST', '/transactions', body)).status).toBe(201);
      rows = { [a]: [tx('1', 1, -5_00, 'Bar Centro')] };
      await sync();
      // La risposta del primo salvataggio si era persa: la persona riprova.
      expect((await call('POST', '/transactions', body)).status).toBe(201);
      expect(await all()).toHaveLength(1);
    });
    it('un estratto riconosce i movimenti scritti a mano', async () => {
      const a = await account('Conto');
      await call('POST', '/transactions', manual(a, 3, -5_00));
      await importRows(a, [[2, -5_00, 'Bar Centro']]);
      expect(await all()).toHaveLength(1);
    });
    it('un estratto vecchio non sposta il saldo di un conto collegato', async () => {
      const a = await account('Conto');
      await link(a);
      balance = { [a]: 100_00 };
      rows = { [a]: [tx('1', 1, -5_00, 'Bar')] };
      await sync();
      await importRows(a, [[200, -40_00, 'Vecchia spesa']]);
      const { accounts } = await boot();
      expect(accounts[0]!.balance).toBe(100_00);
    });
    /** Il CSV di Cash riporta i movimenti con il loro id. */
    const reimport = async (extra: unknown[] = []) =>
      call<{ added: number; present: number; error: string }>(
        'POST',
        '/imports',
        {
          fileName: 'cash.csv',
          coverage: null,
          rows: [
            ...(await all()).map((item) => ({
              id: item.id,
              accountId: item.accountId,
              date: item.date,
              description: item.description,
              amount: item.amount,
              categoryId: null,
              paidBy: null,
              notes: item.notes,
              excluded: item.excluded,
              transferId: null,
            })),
            ...extra,
          ],
        },
      );
    const linked = async () => {
      const a = await account('Conto');
      await link(a);
      balance = { [a]: 100_00 };
      rows = { [a]: [tx('1', 1, -5_00, 'Bar')] };
      await sync();
      await importRows(a, [
        [200, -40_00, 'Vecchia spesa'],
        [190, -10_00, 'Altra spesa'],
      ]);
      return a;
    };
    const opening = async () =>
      (await env.DB.prepare('SELECT opening_balance FROM accounts').first<{
        opening_balance: number;
      }>())!.opening_balance;
    it('reimportare il CSV di Cash non sposta il saldo di un conto collegato', async () => {
      await linked();
      expect((await boot()).accounts[0]!.balance).toBe(100_00);
      // Due volte: la seconda non deve trovare nulla da correggere.
      expect((await reimport()).body).toEqual({ added: 0, present: 3 });
      expect((await boot()).accounts[0]!.balance).toBe(100_00);
      expect((await reimport()).body).toEqual({ added: 0, present: 3 });
      expect((await boot()).accounts[0]!.balance).toBe(100_00);
    });
    it('un CSV con righe già presenti e nuove corregge solo le nuove', async () => {
      const a = await linked();
      const again = await reimport([
        {
          accountId: a,
          date: ago(180),
          description: 'Spesa dimenticata',
          amount: -7_00,
          categoryId: null,
          paidBy: null,
          notes: '',
          excluded: false,
          transferId: null,
        },
      ]);
      expect(again.body).toEqual({ added: 1, present: 3 });
      expect((await boot()).accounts[0]!.balance).toBe(100_00);
    });
    it('un’importazione che non riesce non lascia nulla a metà', async () => {
      const a = await linked();
      await call('POST', '/transactions', manual(a, 150, -3_00));
      const before = { opening: await opening(), rows: await all() };
      const failed = await call<{ error: string }>('POST', '/imports', {
        fileName: 'demo.xlsx',
        coverage: { accountId: a, from: ago(210), to: ago(100) },
        rows: [
          [a, 151, -3_00, 'Bar Centro'],
          [a, 170, -8_00, 'Forno'],
          [crypto.randomUUID(), 170, -8_00, 'Conto che non esiste'],
        ].map(([accountId, days, amount, description]) => ({
          accountId,
          date: ago(days as number),
          description,
          amount,
          categoryId: null,
          paidBy: null,
          notes: '',
          excluded: false,
          transferId: null,
        })),
      });
      expect(failed.status).toBe(409);
      expect(await opening()).toBe(before.opening);
      expect(await all()).toEqual(before.rows);
      const { keys, periods } = (await env.DB.prepare(
        `SELECT (SELECT count(*) FROM transactions
            WHERE import_key IS NOT NULL) AS keys,
          (SELECT count(*) FROM account_imports
            WHERE file_name = 'demo.xlsx') AS periods`,
      ).first<{ keys: number; periods: number }>())!;
      // Le due righe del primo estratto, e nient'altro.
      expect({ keys, periods }).toEqual({ keys: 2, periods: 0 });
    });
    it('un estratto nel conto sbagliato si ferma', async () => {
      const a = await account('Conto A');
      const b = await account('Conto B');
      const list: [number, number, string][] = [
        [5, -5_00, 'Bar'],
        [4, -7_00, 'Forno'],
        [3, -9_00, 'Mercato'],
      ];
      await importRows(a, list);
      const wrong = await importRows(b, list);
      expect(wrong.status).toBe(409);
      expect(wrong.body.error).toMatch(/Conto A/);
      expect(await all()).toHaveLength(3);
    });
  });

  it('la ricevuta PayPal di una persona non finisce sul conto dell’altra', async () => {
    const me = (await boot()).me.id;
    const other = (
      await call<{ id: string }>('POST', '/members', {
        name: `Bruno ${crypto.randomUUID().slice(0, 6)}`,
        accountIds: [],
      })
    ).body.id;
    const mine = await account('Conto A', { ownerId: me });
    const theirs = await account('Conto B', { ownerId: other });
    await importRows(theirs, [[2, -9_99, 'PayPal']]);
    await importRows(mine, [[1, -9_99, 'PayPal Europe']]);
    await env.DB.prepare(
      `INSERT INTO paypal_receipts (id, date, merchant, amount, member_id)
        VALUES ('r', ?, 'Musica', 999, ?)`,
    )
      .bind(ago(3), me)
      .run();
    await matchReceipts(env.DB);
    expect(
      (await all()).find((item) => item.description === 'Musica (PayPal)')
        ?.accountId,
    ).toBe(mine);
  });
});
