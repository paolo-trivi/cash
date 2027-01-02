import { describe, expect, it } from 'vitest';
import {
  bankAlerts,
  banksInScope,
  othersFine,
  type BankAlert,
} from '../src/client/lib/bank-alerts';
import {
  budgetsToWatch,
  childQuestions,
  comparedTo,
  monthLeft,
  netLabel,
  spendingChanges,
  toDo,
  topCategories,
  yearLabel,
} from '../src/client/lib/overview';
import type {
  Account,
  BankAccount,
  BankConnection,
  Category,
  Transaction,
} from '../src/domain/model';
import { scopeOf } from '../src/domain/owners';
import { previousPeriod } from '../src/domain/periods';
import {
  type BudgetProgress,
  countedTransactions,
  expensesByCategory,
  type Slice,
  totals,
} from '../src/domain/summary';

const account = (id: string, extra: Partial<Account> = {}): Account =>
  ({
    id,
    name: id,
    kind: 'bank',
    ownerId: null,
    child: false,
    archived: false,
    balance: 100_00,
    ...extra,
  }) as Account;

describe('avvisi delle banche', () => {
  const now = new Date('2027-01-02T12:00:00');
  const connection = (extra: Partial<BankConnection> = {}): BankConnection => ({
    id: 'c1',
    bank: 'Banca Uno',
    memberId: 'anna',
    validUntil: '2027-05-01T00:00:00Z',
    lastSyncAt: '2027-01-02 06:00:00',
    lastError: null,
    ...extra,
  });
  const row = (extra: Partial<BankAccount> = {}) =>
    ({
      connectionId: 'c1',
      accountId: 'conto',
      balance: 100_00,
      syncedTo: '2027-01-02',
      ...extra,
    }) as BankAccount;
  const alerts = (
    connections: BankConnection[],
    bankAccounts: BankAccount[] = [],
    dailyAt: string | null = '2027-01-02 05:00:00',
  ) =>
    bankAlerts(
      [account('conto')],
      { connections, bankAccounts, dailyAt },
      (item) => item.bank,
      now,
    );

  it('tace se le banche si leggono', () => {
    expect(alerts([connection()], [row()])).toEqual([]);
  });

  it('dice per nome un errore, una scadenza e un fermo, e sono urgenti', () => {
    const list = alerts([
      connection({ bank: 'Banca Uno', lastError: 'La banca non risponde.' }),
      connection({ bank: 'Banca Due', validUntil: '2027-01-07T12:00:00Z' }),
      connection({ bank: 'Banca Tre', validUntil: '2026-12-30T12:00:00Z' }),
      connection({ bank: 'Banca Quattro', lastSyncAt: '2026-12-28 06:00:00' }),
    ]);
    expect(list.map((item) => item.short)).toEqual([
      'Banca Uno non si aggiorna',
      'Banca Due: da rinnovare entro il 7 gen',
      'Banca Tre: autorizzazione scaduta',
      'Banca Quattro ferma da 5 giorni',
    ]);
    expect(list[0]!.text).toBe('Banca Uno: La banca non risponde.');
    expect(list.every((item) => item.urgent)).toBe(true);
  });

  it('segnala il mattino saltato e i giorni che la banca non ridà', () => {
    const list = alerts(
      [connection()],
      [row({ syncedTo: '2026-09-01' })],
      '2026-12-30 05:00:00',
    );
    expect(list.map((item) => item.short)).toEqual([
      'Banche e prezzi fermi dal 30 dic 2026',
      '«conto»: mancano dei giorni',
    ]);
  });

  it('un saldo diverso va controllato, ma non è un guasto', () => {
    expect(alerts([connection()], [row({ balance: 99_00 })])).toEqual([
      {
        text: '«conto»: il saldo non coincide con quello della banca.',
        short: '«conto»: saldo diverso dalla banca',
        urgent: false,
      },
    ]);
  });

  it('con una banca in errore dice se le altre vanno', () => {
    const broken = connection({ lastError: 'Errore.' });
    expect(othersFine([broken, connection()], now)).toBe(true);
    expect(othersFine([broken], now)).toBe(false);
    expect(othersFine([connection()], now)).toBe(false);
  });
});

describe('avvisi delle banche nella vista di un figlio', () => {
  const accounts = [
    account('conto', { ownerId: 'anna' }),
    account('libretto', { ownerId: 'leo', child: true }),
    account('salvadanaio', { ownerId: 'ada', child: true }),
  ];
  const automation = {
    connections: [{ id: 'c1' }, { id: 'c2' }] as BankConnection[],
    bankAccounts: [
      { connectionId: 'c1', accountId: 'conto' },
      { connectionId: 'c2', accountId: 'libretto' },
    ] as BankAccount[],
    dailyAt: '2027-01-02 05:00:00',
  };
  const banks = (scope: string) =>
    banksInScope(accounts, automation, scope).automation.connections.map(
      (item) => item.id,
    );

  it('restano solo le banche da cui arrivano i suoi soldi', () => {
    expect(banks(scopeOf('leo'))).toEqual(['c2']);
    expect(banks(scopeOf('ada'))).toEqual([]);
  });

  it('un adulto e la famiglia le vedono tutte', () => {
    for (const scope of ['', scopeOf(null), scopeOf('anna')])
      expect(banksInScope(accounts, automation, scope)).toEqual({
        accounts,
        automation,
      });
  });
});

describe('riga «Da fare»', () => {
  const none = { banks: [], transfers: 0, proposals: 0, questions: 0 };
  const bank = (short: string, urgent = true): BankAlert => ({
    text: `${short}.`,
    short,
    urgent,
  });

  it('senza nulla da fare conta zero', () => {
    expect(toDo(none)).toMatchObject({ count: 0, urgent: false });
  });

  it('conta una per una le cose e le riassume', () => {
    expect(toDo({ ...none, transfers: 1, proposals: 2, questions: 4 })).toEqual(
      {
        count: 7,
        title: '7 cose da controllare',
        detail: ['1 giroconto · 2 nuove scadenze · 4 domande'],
        urgent: false,
      },
    );
    expect(toDo({ ...none, questions: 1 })).toMatchObject({
      title: '1 cosa da controllare',
      detail: ['1 domanda'],
    });
  });

  it('un guasto si legge per nome, non solo come numero', () => {
    expect(
      toDo({
        ...none,
        banks: [bank('Banca Uno non si aggiorna')],
        questions: 50,
      }),
    ).toEqual({
      count: 51,
      title: '51 cose da controllare',
      detail: ['Banca Uno non si aggiorna'],
      urgent: true,
    });
    expect(
      toDo({ ...none, banks: ['A', 'B', 'C', 'D'].map((name) => bank(name)) })
        .detail,
    ).toEqual(['A', 'B', 'e 2 altri avvisi']);
  });

  it('un saldo diverso non fa scattare l’allarme', () => {
    expect(
      toDo({ ...none, banks: [bank('saldo', false)], transfers: 2 }),
    ).toMatchObject({
      count: 3,
      detail: ['saldo · 2 giroconti'],
      urgent: false,
    });
  });
});

it('le domande sui figli riguardano solo i conti che si guardano', () => {
  const accounts = [
    account('comune'),
    account('di-anna', { ownerId: 'anna' }),
    account('di-leo', { ownerId: 'leo', child: true }),
  ];
  const move = {
    id: 'preso',
    accountId: 'di-leo',
    transferAccountId: 'di-anna',
    amount: -50_00,
    date: '2026-12-01',
    childUse: null,
  } as Transaction;
  const of = (scope: string) => childQuestions([move], accounts, scope).length;
  expect(of('')).toBe(1);
  expect(of(scopeOf('leo'))).toBe(1);
  expect(of(scopeOf('anna'))).toBe(1);
  expect(of(scopeOf(null))).toBe(0);
});

describe('budget da tenere d’occhio', () => {
  const item = (categoryId: string, spent: number): BudgetProgress => ({
    categoryId,
    name: categoryId,
    budget: 100_00,
    spent,
  });
  const progress = [
    item('superato', 100_01),
    item('finito', 100_00),
    item('quasi', 80_00),
    item('bene', 79_99),
    item('rimborsato', -5_00),
  ];
  const names = (closed: boolean) =>
    budgetsToWatch(progress, closed).map(({ categoryId }) => categoryId);

  it('nel periodo in corso: superati o dall’80%, come le notifiche', () => {
    expect(names(false)).toEqual(['superato', 'finito', 'quasi']);
  });
  it('in un periodo chiuso: solo quelli superati', () => {
    expect(names(true)).toEqual(['superato']);
  });
});

it('le cinque categorie più grandi, e quanto fanno le altre', () => {
  const slices = [90, 50, 30, 20, 10, 5, -2].map(
    (amount, index) => ({ id: String(index), amount }) as Slice,
  );
  const { top, rest } = topCategories(slices);
  expect(top.map((item) => item.amount)).toEqual([90, 50, 30, 20, 10]);
  expect(rest).toEqual({ count: 2, amount: 3 });
  expect(topCategories(slices.slice(0, 5)).rest.count).toBe(0);
});

describe('differenza fra entrate e uscite', () => {
  it('si chiama risparmio solo se non è negativa', () => {
    expect(netLabel(1, true)).toBe('Risparmio del mese');
    expect(netLabel(0, false)).toBe('Risparmio');
    expect(netLabel(-1, true)).toBe('Entrate meno uscite');
    expect(netLabel(-1, false)).toBe('Entrate meno uscite');
  });
  it('dice a quale anno si riferisce il totale', () => {
    expect(yearLabel('2027', '2027-01-02')).toBe('Da inizio anno');
    expect(yearLabel('2026', '2027-01-02')).toBe('In tutto il 2026');
  });
});

describe('Ti restano', () => {
  const today = '2027-01-10';
  const bill = (nextDate: string, amount = -100_00, active = true) => ({
    nextDate,
    amount,
    active,
  });
  const left = (items: ReturnType<typeof bill>[], period = '2027-01') =>
    monthLeft(1_000_00, items, period, today);

  it('toglie dal saldo le uscite che scadono entro la fine del mese', () => {
    expect(
      left([bill(today), bill('2027-01-31', -50_00), bill('2027-02-01')]),
    ).toEqual({ toPay: 150_00, left: 850_00 });
  });
  it('conta anche quelle in ritardo, non ancora registrate', () => {
    expect(left([bill('2026-12-22')])).toEqual({
      toPay: 100_00,
      left: 900_00,
    });
  });
  it('non conta le sospese e non somma le entrate attese', () => {
    expect(
      left([
        bill('2027-01-20'),
        bill('2027-01-20', -70_00, false),
        bill('2027-01-27', 2_000_00),
      ]),
    ).toEqual({ toPay: 100_00, left: 900_00 });
  });
  it('senza più nulla da pagare resta tutto il saldo', () => {
    expect(left([bill('2027-02-20')])).toEqual({ toPay: 0, left: 1_000_00 });
  });
  it('può mancare qualcosa', () => {
    expect(left([bill('2027-01-20', -1_200_00)])?.left).toBe(-200_00);
  });
  it('senza scadenze da pagare, o fuori dal mese in corso, non c’è', () => {
    expect(left([])).toBeUndefined();
    expect(
      left([bill('2027-01-27', 2_000_00), bill('2027-01-20', -1, false)]),
    ).toBeUndefined();
    for (const period of ['2026-12', '2027-02', '2027'])
      expect(left([bill('2027-01-20')], period)).toBeUndefined();
  });
});

describe('Cosa è cambiato', () => {
  const slice = (id: string, amount: number) =>
    ({ id, name: id, amount, count: 1, children: [] }) satisfies Slice;
  const names = (items: { id: string }[]) => items.map(({ id }) => id);

  it('divide chi è salito e chi è sceso, dalla differenza più grande', () => {
    const { more, less } = spendingChanges(
      [slice('casa', 90), slice('auto', 80), slice('bar', 10), slice('tv', 1)],
      [slice('casa', 70), slice('bar', 40), slice('auto', 20), slice('tv', 5)],
    );
    expect(more).toEqual([
      { id: 'auto', name: 'auto', now: 80, before: 20, diff: 60 },
      { id: 'casa', name: 'casa', now: 90, before: 70, diff: 20 },
    ]);
    expect(names(less)).toEqual(['bar', 'tv']);
  });
  it('comprende una categoria nuova e una sparita', () => {
    const { more, less } = spendingChanges(
      [slice('regali', 50)],
      [slice('viaggi', 30)],
    );
    expect(more).toMatchObject([{ id: 'regali', before: 0, diff: 50 }]);
    expect(less).toMatchObject([{ id: 'viaggi', now: 0, diff: -30 }]);
  });
  it('tace su chi non è cambiato; a parità segue il nome', () => {
    const { more, less } = spendingChanges(
      [slice('b', 20), slice('a', 20), slice('uguale', 5)],
      [slice('uguale', 5)],
    );
    expect(names(more)).toEqual(['a', 'b']);
    expect(less).toEqual([]);
  });
  it('le differenze sommano a quella delle uscite, senza eccezionali', () => {
    const categories = [
      { id: 'casa', name: 'Casa', parentId: null },
      { id: 'mobili', name: 'Mobili', parentId: 'casa' },
      { id: 'spesa', name: 'Spesa', parentId: null },
      { id: 'giri', name: 'Giri', parentId: null, excluded: true },
    ] as Category[];
    const move = (categoryId: string | null, amount: number, extra = {}) =>
      ({ categoryId, amount, date: '2027-01-02', ...extra }) as Transaction;
    const now = countedTransactions(
      [
        move('mobili', -900_00, { exceptional: 800_00 }),
        move('spesa', -60_00),
        // Un rimborso riduce la spesa.
        move('spesa', 20_00),
        move('giri', -500_00),
        move(null, -5_00),
      ],
      categories,
    );
    const before = countedTransactions(
      [move('casa', -30_00), move('spesa', -70_00)],
      categories,
    );
    const { more, less } = spendingChanges(
      expensesByCategory(now, categories),
      expensesByCategory(before, categories),
    );
    expect(more.map(({ id, diff }) => [id, diff])).toEqual([
      ['casa', 70_00],
      ['none', 5_00],
    ]);
    expect(less.map(({ id, diff }) => [id, diff])).toEqual([['spesa', -30_00]]);
    expect([...more, ...less].reduce((sum, { diff }) => sum + diff, 0)).toBe(
      totals(now, categories).expense - totals(before, categories).expense,
    );
  });
});

describe('con che cosa si confronta', () => {
  const than = (period: string, today: string, long?: boolean) =>
    comparedTo(previousPeriod(period, today), period, long);

  it('un mese in corso: i primi giorni del mese prima', () => {
    expect(than('2027-01', '2027-01-02')).toBe('al 1–2 dic');
    expect(than('2027-01', '2027-01-02', true)).toBe('al 1–2 dicembre');
    expect(than('2027-01', '2027-01-01', true)).toBe('al 1° dicembre');
  });
  it('un mese chiuso: il mese prima, per nome', () => {
    expect(than('2026-12', '2027-01-02')).toBe('a novembre');
    expect(than('2026-09', '2027-01-02')).toBe('ad agosto');
    expect(than('2027-03', '2027-03-31')).toBe('a febbraio');
  });
  it('un anno o due date: con l’anno', () => {
    expect(than('2026', '2027-01-02')).toBe('al 2025');
    expect(than('2027', '2027-01-02')).toBe('al 1–2 gen 2026');
    expect(than('2026-03-19_2026-03-29', '2027-01-02')).toBe(
      'all’8–18 mar 2026',
    );
    expect(than('2026-07-01_2026-09-30', '2027-01-02')).toBe(
      'ad apr – giu 2026',
    );
    expect(than('2026-03-10_2026-04-18', '2027-01-02')).toBe(
      'al 29 gen – 9 mar 2026',
    );
  });
});
