import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { shiftDays } from '../src/domain/dates';
import type { Bootstrap, Transaction } from '../src/domain/model';
import {
  detect,
  isLate,
  merchantKey,
  settle,
  yearlyAmount,
  type Payment,
} from '../src/domain/recurring';
import { createApp } from '../worker/app';
import { romeDate } from '../worker/automation';
import type { Env } from '../worker/env';
import { updateRecurring } from '../worker/recurring';
import { ORIGIN, testEnv } from './helpers';

let counter = 0;
const pay = (date: string, amount: number, description: string): Payment => ({
  id: `p${++counter}`,
  date,
  amount,
  description,
  accountId: 'conto',
  categoryId: null,
});
const monthly = (description: string, amount: number, months: number[]) =>
  months.map((month) =>
    pay(`2026-${String(month).padStart(2, '0')}-15`, amount, description),
  );

describe('nome dell’esercente', () => {
  it.each([
    ['FIBRA DEMO S P A', 'fibrademo'],
    ['Fibra Demo S.p.A.', 'fibrademo'],
    ['Fibra Demo (PayPal)', 'fibrademo'],
    [
      'Addebito diretto disposto a favore di FIBRA DEMO SPA MANDATO X42',
      'fibrademo',
    ],
    ['Musica Demo*AB12CD34 MILAN', 'musicademomilan'],
    ['Casa Spaziale', 'casaspaziale'],
  ])('%s', (text, key) => expect(merchantKey(text)).toBe(key));
});

describe('proposte dai movimenti', () => {
  const find = (payments: Payment[], known: string[] = []) =>
    detect(payments, known, '2026-07-01').map(
      ({ merchant, frequency, amount, nextDate, variable, payments: n }) => ({
        merchant,
        frequency,
        amount,
        nextDate,
        variable,
        n,
      }),
    );

  it('riconosce un abbonamento anche fra altri acquisti', () => {
    expect(
      find([
        ...monthly('Video Demo', -9_99, [3, 4, 5, 6]),
        pay('2026-06-20', -45_00, 'Video Demo'),
      ]),
    ).toEqual([
      {
        merchant: 'videodemo',
        frequency: 'monthly',
        amount: -9_99,
        nextDate: '2026-07-15',
        variable: false,
        n: 4,
      },
    ]);
  });
  it('riconosce una bolletta variabile con date irregolari', () => {
    expect(
      find([
        pay('2025-11-09', -100_00, 'Luce Demo'),
        pay('2026-01-19', -160_00, 'Luce Demo'),
        pay('2026-03-05', -140_00, 'Luce Demo'),
        pay('2026-05-18', -120_00, 'Luce Demo'),
      ]),
    ).toMatchObject([
      { frequency: 'bimonthly', amount: -130_00, variable: true },
    ]);
  });
  it('riconosce una spesa annuale dal secondo pagamento', () => {
    expect(
      find([
        pay('2025-06-10', -50_00, 'Club Demo'),
        pay('2026-06-12', -52_00, 'Club Demo'),
        pay('2025-06-10', -50_00, 'Pizzeria Demo'),
        pay('2026-06-12', -55_00, 'Pizzeria Demo'),
      ]),
    ).toMatchObject([
      { merchant: 'clubdemo', frequency: 'yearly', nextDate: '2027-06-12' },
    ]);
  });
  it('non propone spese cessate, irregolari, note o commissioni', () => {
    expect(
      find([
        ...monthly('Cessato Demo', -9_99, [1, 2, 3, 4]),
        pay('2026-06-01', -20_00, 'Bar Demo'),
        pay('2026-06-04', -21_00, 'Bar Demo'),
        pay('2026-06-25', -20_00, 'Bar Demo'),
      ]),
    ).toEqual([]);
    expect(find(monthly('Noto Demo', -5_00, [4, 5, 6]), ['notodemo'])).toEqual(
      [],
    );
    expect(
      find(monthly('Commissione addebito PayPal', -80, [4, 5, 6])),
    ).toEqual([]);
    expect(find(monthly('Stipendio Demo', 1000_00, [4, 5, 6]))).toEqual([]);
  });
});

describe('abbinamento ai pagamenti', () => {
  const due = (extra = {}) => ({
    id: 'r',
    amount: -10_00,
    frequency: 'monthly' as const,
    nextDate: '2026-05-31',
    anchorDay: 31,
    active: true,
    matchText: 'video demo',
    variable: false,
    lastDate: null,
    linked: true,
    ...extra,
  });

  it('passa alla scadenza dopo e aggiorna un rincaro', () => {
    const payment = pay('2026-06-02', -12_00, 'Video Demo (PayPal)');
    expect(settle([due()], [payment])).toEqual([
      {
        id: 'r',
        payments: [payment.id],
        amount: -12_00,
        dueDate: '2026-05-31',
        nextDate: '2026-06-30',
        anchorDay: 31,
        active: true,
      },
    ]);
  });
  it('ignora altri esercenti, importi lontani e scadenze a mano', () => {
    const payments = [
      pay('2026-05-31', -10_00, 'Altro Demo'),
      pay('2026-05-31', -50_00, 'Video Demo'),
      pay('2026-05-31', 10_00, 'Video Demo'),
    ];
    expect(settle([due()], payments)).toEqual([]);
    expect(
      settle(
        [due({ matchText: null })],
        [pay('2026-05-31', -10_00, 'Video Demo')],
      ),
    ).toEqual([]);
  });
  it('recupera più mesi, saltandone uno senza pagamento', () => {
    const [result] = settle(
      [due()],
      [
        pay('2026-05-31', -10_00, 'Video Demo'),
        pay('2026-07-31', -10_00, 'Video Demo'),
      ],
    );
    expect(result).toMatchObject({ nextDate: '2026-08-31' });
    expect(result!.payments).toHaveLength(2);
  });
  it('si sospende dopo l’ultima rata', () => {
    expect(
      settle(
        [due({ lastDate: '2026-05-31' })],
        [pay('2026-05-31', -10_00, 'Video Demo')],
      ),
    ).toMatchObject([{ active: false }]);
  });
  it('dà qualche giorno di tolleranza prima di segnalare un ritardo', () => {
    expect(isLate(due(), '2026-06-05')).toBe(false);
    expect(isLate(due(), '2026-06-06')).toBe(true);
    expect(isLate(due({ matchText: null }), '2026-06-01')).toBe(true);
    expect(yearlyAmount(due({ frequency: 'bimonthly' }))).toBe(-60_00);
  });
});

describe('scadenze imparate', () => {
  let env: Env;
  let dispose: () => Promise<void>;
  const app = createApp(async () => 'anna@example.com');
  const today = romeDate();
  const ago = (days: number) => shiftDays(today, -days);

  beforeAll(async () => {
    ({ env, dispose } = await testEnv());
  });
  afterAll(() => dispose());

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
      body: (text ? JSON.parse(text) : undefined) as T,
    };
  }
  const state = async () => (await call<Bootstrap>('GET', '/bootstrap')).body;
  const importRows = (
    accountId: string,
    rows: [days: number, amount: number, description: string][],
  ) =>
    call('POST', '/imports', {
      fileName: 'demo.xlsx',
      coverage: null,
      rows: rows.map(([days, amount, description]) => ({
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
    });

  it('propone, accetta, segue il prezzo e ricorda gli scarti', async () => {
    const accountId = (
      await call<{ id: string }>('POST', '/accounts', {
        name: 'Conto',
        kind: 'bank',
        bank: null,
        ownerId: null,
        openingBalance: 0,
        archived: false,
      })
    ).body.id;
    await importRows(
      accountId,
      [92, 62, 31].flatMap((days): [number, number, string][] => [
        [days, -10_00, 'Video Demo'],
        [days, -20_00, 'Palestra Demo'],
      ]),
    );
    expect((await state()).suggestions.map((item) => item.merchant)).toEqual([
      'palestrademo',
      'videodemo',
    ]);

    expect((await call('DELETE', '/suggestions/palestrademo')).status).toBe(
      204,
    );
    expect(
      (await call('POST', '/suggestions/videodemo/accept', {})).status,
    ).toBe(204);
    expect(
      (await call('POST', '/suggestions/videodemo/accept', {})).status,
    ).toBe(404);
    let data = await state();
    expect(data.suggestions).toEqual([]);
    expect(data.recurring).toMatchObject([
      { amount: -10_00, paidDate: ago(31), previousAmount: null },
    ]);

    // L'addebito vero, rincarato: nessun movimento in più.
    await importRows(accountId, [
      [1, -11_00, 'Video Demo (PayPal)'],
      [1, -20_00, 'Palestra Demo'],
    ]);
    data = await state();
    expect(data.suggestions).toEqual([]);
    expect(data.recurring).toMatchObject([
      {
        amount: -11_00,
        previousAmount: -10_00,
        changedDate: ago(1),
        paidDate: ago(1),
      },
    ]);
    expect(data.recurring[0]!.nextDate > today).toBe(true);
    const list = await call<Transaction[]>(
      'GET',
      '/transactions?from=2000-01-01&to=2099-12-31',
    );
    expect(list.body).toHaveLength(8);

    // Una seconda lettura non cambia nulla.
    await updateRecurring(env.DB, today);
    expect((await state()).recurring).toEqual(data.recurring);

    // Una scadenza eliminata non viene riproposta.
    await call('DELETE', `/recurring/${data.recurring[0]!.id}`);
    await updateRecurring(env.DB, today);
    data = await state();
    expect(data.recurring).toEqual([]);
    expect(data.suggestions).toEqual([]);
  });

  it('chiede delle spese grandi e tiene a parte quelle eccezionali', async () => {
    const accountId = (await state()).accounts[0]!.id;
    const list = async () =>
      (
        await call<Transaction[]>(
          'GET',
          '/transactions?from=2000-01-01&to=2099-12-31',
        )
      ).body;
    const unusual = async () =>
      (await state()).unusual.map((item) => [item.description, item.amount]);
    const bulk = (ids: string[], exceptional: boolean, event?: string) =>
      call('POST', '/transactions/bulk', {
        action: 'exceptional',
        ids,
        exceptional,
        event: event ?? null,
        ...(event ? { notes: 'Casa nuova' } : {}),
      });
    await importRows(accountId, [
      [50, -2000_00, 'Traslochi Demo'],
      [45, -150_00, 'Traslochi Demo'],
      [44, -40_00, 'Traslochi Demo'],
      [20, -700_00, 'Divani Demo'],
      [500, -900_00, 'Molto Vecchia'],
      [10, 900_00, 'Entrata Demo'],
    ]);
    expect(await unusual()).toEqual([
      ['Divani Demo', -700_00],
      ['Traslochi Demo', -2000_00],
    ]);
    const before = (await state()).accounts[0]!.balance;
    const find = async (amount: number) =>
      (await list()).find((item) => item.amount === amount)!;

    // Le altre spese dello stesso evento si propongono anche se più piccole.
    await bulk([(await find(-2000_00)).id], true, ' Trasloco ');
    expect(await unusual()).toEqual([
      ['Divani Demo', -700_00],
      ['Traslochi Demo', -150_00],
    ]);
    await bulk([(await find(-150_00)).id], true, 'trasloco');
    expect((await find(-150_00)).notes).toBe('Casa nuova');
    await bulk([(await find(-150_00)).id], true, 'trasloco');
    expect((await find(-150_00)).notes).toBe('Casa nuova. Casa nuova');
    await bulk([(await find(-700_00)).id], false);
    expect(await unusual()).toEqual([]);
    const after = await state();
    expect(after.accounts[0]!.balance).toBe(before);
    expect(after.events).toMatchObject([{ amount: -2150_00, count: 2 }]);

    // Una spesa in una categoria esclusa non conta, come nelle righe accanto.
    const away = await call<{ id: string }>('POST', '/categories', {
      name: 'Fuori dai totali',
      parentId: null,
      icon: null,
      excluded: true,
    });
    const small = await find(-150_00);
    await call('PUT', `/transactions/${small.id}`, {
      date: small.date,
      description: small.description,
      amount: small.amount,
      accountId,
      categoryId: away.body.id,
      paidBy: null,
      notes: small.notes,
      excluded: false,
    });
    expect((await state()).events).toMatchObject([
      { amount: -2000_00, count: 1 },
    ]);

    // Una parte sola; se chi salva non ne parla, la scelta resta.
    const income = await find(900_00);
    const input = {
      date: income.date,
      description: income.description,
      amount: income.amount,
      accountId,
      categoryId: null,
      paidBy: null,
      notes: '',
      excluded: false,
    };
    const save = (extra: object) =>
      call('PUT', `/transactions/${income.id}`, { ...input, ...extra });
    expect((await save({ exceptional: 300_00, event: '' })).status).toBe(204);
    expect((await save({ notes: 'premio' })).status).toBe(204);
    expect(await find(900_00)).toMatchObject({
      exceptional: 300_00,
      event: null,
      notes: 'premio',
    });
    expect((await save({ exceptional: 900_01 })).status).toBe(400);
  });

  it('la parte eccezionale non cambia le scadenze né le proposte', async () => {
    const accountId = (await state()).accounts[0]!.id;
    await importRows(accountId, [
      [92, -30_00, 'Corso Demo'],
      [62, -30_00, 'Corso Demo'],
      [31, -30_00, 'Corso Demo'],
      [92, 1000_00, 'Ditta Demo'],
      [62, 1000_00, 'Ditta Demo'],
      [31, 1800_00, 'Ditta Demo'],
    ]);
    const { body } = await call<Transaction[]>(
      'GET',
      '/transactions?from=2000-01-01&to=2099-12-31',
    );
    await call('POST', '/transactions/bulk', {
      action: 'exceptional',
      ids: body
        .filter((item) => item.description === 'Corso Demo')
        .map((item) => item.id),
      exceptional: true,
      event: null,
    });
    expect(
      (await state()).suggestions.map((item) => item.merchant),
    ).not.toContain('corsodemo');

    const bonus = body.find((item) => item.amount === 1800_00)!;
    await env.DB.prepare(
      'UPDATE transactions SET exceptional = 80000 WHERE id = ?',
    )
      .bind(bonus.id)
      .run();
    await call('POST', '/recurring', {
      description: 'Stipendio',
      amount: 1000_00,
      accountId,
      categoryId: null,
      paidBy: null,
      frequency: 'monthly',
      nextDate: ago(31),
      active: true,
      notes: '',
      matchText: 'ditta demo',
      variable: false,
      lastDate: null,
      remindDays: null,
    });
    expect(
      (await state()).recurring.find((item) => item.matchText === 'ditta demo'),
    ).toMatchObject({
      amount: 1000_00,
      previousAmount: null,
      paidDate: ago(31),
    });
    await env.DB.prepare('DELETE FROM recurring').run();
  });

  it('usa la media per gli importi variabili e rifiuta nomi troppo corti', async () => {
    const accountId = (await state()).accounts[0]!.id;
    await importRows(accountId, [
      [120, -100_00, 'Luce Demo'],
      [60, -140_00, 'Luce Demo'],
      [1, -180_00, 'Luce Demo'],
    ]);
    const input = {
      description: 'Luce',
      amount: -120_00,
      accountId,
      categoryId: 'bollette-luce',
      paidBy: null,
      frequency: 'bimonthly',
      nextDate: today,
      active: true,
      notes: '',
      matchText: 'gas demo, luce demo',
      variable: true,
      lastDate: null,
    };
    expect(
      (await call('POST', '/recurring', { ...input, matchText: 'lu' })).status,
    ).toBe(400);
    expect((await call('POST', '/recurring', input)).status).toBe(201);
    expect((await state()).recurring).toMatchObject([
      { amount: -140_00, paidDate: ago(1), previousAmount: null },
    ]);
  });
});
