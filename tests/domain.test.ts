import { describe, expect, it } from 'vitest';
import {
  dailyLate,
  lostDays,
  skippedText,
  staleDays,
} from '../src/domain/bank-health';
import { lateMessage, timeoutFor } from '../src/client/lib/timeouts';
import { writtenCapital } from '../src/domain/bank-text';
import { childDebts, undecidedUses } from '../src/domain/children';
import { exportCsv, parseCashCsv } from '../src/domain/csv';
import {
  ageText,
  isIsoDate,
  mergeRanges,
  nextOccurrence,
  rangeGaps,
} from '../src/domain/dates';
import type {
  Account,
  Category,
  Member,
  Transaction,
} from '../src/domain/model';
import {
  exchangeLines,
  exchanges,
  inScope,
  isChildScope,
  onAccountsOf,
  scopes,
} from '../src/domain/owners';
import {
  parsePeriod,
  periodBetween,
  periodMonth,
  periodMonths,
  previousPeriod,
  quickPeriods,
  shiftPeriod,
} from '../src/domain/periods';
import { eur, parseEuro, plainEuro } from '../src/domain/money';
import { matchRule } from '../src/domain/rules';
import {
  balances,
  budgetProgress,
  countedTransactions,
  exceptionalTransactions,
  dailyProgress,
  EMPTY_FILTER,
  expenseFlow,
  expensesByCategory,
  filterTransactions,
  monthlyTotals,
  totals,
} from '../src/domain/summary';

const category = (
  id: string,
  parentId: string | null = null,
  excluded = false,
  income = false,
): Category => ({
  id,
  name: id,
  parentId,
  icon: null,
  excluded,
  income,
});
const categories = [
  category('Casa'),
  category('Luce', 'Casa'),
  category('Spesa'),
  category('Giroconti', null, true),
  category('Entrate', null, false, true),
  category('Stipendio', 'Entrate'),
];
let next = 0;
const movement = (
  amount: number,
  extra: Partial<Transaction> = {},
): Transaction => ({
  id: `00000000-0000-4000-8000-${String(++next).padStart(12, '0')}`,
  date: '2026-03-10',
  time: null,
  description: 'Demo',
  amount,
  accountId: 'a1',
  categoryId: null,
  paidBy: null,
  notes: '',
  excluded: false,
  exceptional: null,
  childUse: null,
  event: null,
  createdBy: 'm1',
  transferId: null,
  imported: false,
  transferAccountId: null,
  synced: false,
  hintId: null,
  hintAccountId: null,
  ...extra,
});

describe('importi', () => {
  it.each([
    ['1.234,56', 123456],
    ['12,5', 1250],
    ['12.50', 1250],
    ['1.234', 123400],
    ['-0,01', -1],
    ['€ 7', 700],
    ['1,234', undefined],
    ['12,345', undefined],
    ['abc', undefined],
    ['', undefined],
  ])('legge «%s»', (text, cents) => expect(parseEuro(text)).toBe(cents));
  it('scrive in formato italiano', () => {
    expect(eur(-123456).replace(/\s/g, ' ')).toBe('-1.234,56 €');
    expect([plainEuro(-5), plainEuro(1250)]).toEqual(['-0,05', '12,50']);
  });
});

describe('date', () => {
  it('calcola l’età, in mesi fino ai due anni', () => {
    expect(ageText('2026-03-10', '2026-04-09')).toBe('0 mesi');
    expect(ageText('2026-03-10', '2026-04-10')).toBe('1 mese');
    expect(ageText('2024-03-10', '2026-03-09')).toBe('23 mesi');
    expect(ageText('2024-03-10', '2026-03-10')).toBe('2 anni');
    expect(ageText('2008-12-31', '2026-12-30')).toBe('17 anni');
  });

  it('riconosce solo giorni esistenti', () =>
    expect(['2026-02-28', '2026-02-29', '2026-2-1'].map(isIsoDate)).toEqual([
      true,
      false,
      false,
    ]));
  it('mantiene la fine del mese', () => {
    expect(nextOccurrence('2026-01-31', 'monthly', 31)).toBe('2026-02-28');
    expect(nextOccurrence('2026-02-28', 'monthly', 31)).toBe('2026-03-31');
    expect(nextOccurrence('2024-02-29', 'yearly', 29)).toBe('2025-02-28');
    expect(nextOccurrence('2026-12-28', 'weekly', 28)).toBe('2027-01-04');
  });
  it('trova i giorni non coperti dagli estratti', () => {
    const merged = mergeRanges([
      { from: '2026-03-01', to: '2026-03-31' },
      { from: '2026-01-01', to: '2026-01-20' },
      { from: '2026-01-21', to: '2026-01-31' },
    ]);
    expect(merged).toHaveLength(2);
    expect(rangeGaps(merged)).toEqual([
      { from: '2026-02-01', to: '2026-02-28' },
    ]);
  });
});

it('sceglie la regola più specifica ignorando punteggiatura e maiuscole', () => {
  const rules = [
    { matchText: 'paypal', categoryId: 'Altro' },
    { matchText: 'PayPal Video', categoryId: 'Svago' },
  ];
  expect(matchRule('PAYPAL *VIDEO 123', rules)).toBe('Svago');
  expect(matchRule('bar', rules)).toBeNull();
});

describe('periodi', () => {
  it('riconosce mesi, anni e date, e rifiuta il resto', () => {
    expect(parsePeriod('2028-02')).toEqual({
      from: '2028-02-01',
      to: '2028-02-29',
    });
    expect(parsePeriod('2026')?.to).toBe('2026-12-31');
    for (const bad of [
      '',
      '2026-13',
      '2026-03-10',
      '2026-03-10_2026-03-09',
      '2026-03-10_x',
      '2026-01-01_2026-01-02_2026-01-03',
    ])
      expect(parsePeriod(bad), bad).toBeUndefined();
    expect(periodBetween({ from: '2026-02-01', to: '2026-02-28' })).toBe(
      '2026-02',
    );
    expect(periodBetween({ from: '2026-01-01', to: '2026-12-31' })).toBe(
      '2026',
    );
  });
  it('si sposta di mesi interi o di giorni', () => {
    expect(shiftPeriod('2027-01', -1)).toBe('2026-12');
    expect(shiftPeriod('2026', 1)).toBe('2027');
    expect(shiftPeriod('2026-11-01_2027-01-31', -1)).toBe(
      '2026-08-01_2026-10-31',
    );
    expect(shiftPeriod('2026-03-10_2026-03-16', -1)).toBe(
      '2026-03-03_2026-03-09',
    );
  });
  it('confronta un periodo lungo in corso solo con gli stessi giorni', () => {
    expect(previousPeriod('2027', '2027-01-10')).toBe('2026-01-01_2026-01-10');
    expect(previousPeriod('2026', '2027-01-10')).toBe('2025');
    expect(previousPeriod('2026-12-01_2027-01-31', '2027-01-31')).toBe(
      '2026-10-01_2026-11-30',
    );
  });
  it('confronta un mese in corso con gli stessi giorni del mese prima', () => {
    expect(previousPeriod('2027-01', '2027-01-02')).toBe(
      '2026-12-01_2026-12-02',
    );
    expect(previousPeriod('2027-01', '2027-01-01')).toBe(
      '2026-12-01_2026-12-01',
    );
    // Anche nell'ultimo giorno: febbraio non si misura con 31 giorni.
    expect(previousPeriod('2027-02', '2027-02-28')).toBe(
      '2027-01-01_2027-01-28',
    );
    expect(previousPeriod('2028-02', '2028-02-29')).toBe(
      '2028-01-01_2028-01-29',
    );
  });
  it('se il mese prima è più corto, lo prende fino alla fine', () => {
    expect(previousPeriod('2027-03', '2027-03-31')).toBe('2027-02');
    expect(previousPeriod('2027-03', '2027-03-28')).toBe('2027-02');
    expect(previousPeriod('2027-03', '2027-03-27')).toBe(
      '2027-02-01_2027-02-27',
    );
    // Nel 2028 febbraio ha 29 giorni.
    expect(previousPeriod('2028-03', '2028-03-28')).toBe(
      '2028-02-01_2028-02-28',
    );
    expect(previousPeriod('2028-03', '2028-03-31')).toBe('2028-02');
  });
  it('confronta un mese chiuso, o futuro, con il mese prima intero', () => {
    expect(previousPeriod('2026-12', '2027-01-02')).toBe('2026-11');
    expect(previousPeriod('2027-02', '2027-03-01')).toBe('2027-01');
    expect(previousPeriod('2027-02', '2027-01-02')).toBe('2027-01');
  });
  it('sa quale mese mostrare e quali mesi tocca', () => {
    expect(periodMonth('2027', '2027-03-10')).toBe('2027-03');
    expect(periodMonth('2026', '2027-03-10')).toBe('2026-12');
    expect(periodMonths('2026-12-20_2027-02-03')).toEqual([
      '2026-12',
      '2027-01',
      '2027-02',
    ]);
    expect(quickPeriods('2027-01-10').map((item) => item.value)).toEqual([
      '2027-01',
      '2026-12',
      '2026-11-01_2027-01-31',
      '2026-02-01_2027-01-31',
      '2027',
      '2026',
    ]);
  });
});

describe('persone', () => {
  const accounts = [
    { id: 'a', ownerId: 'p1' },
    { id: 'a2', ownerId: 'p1' },
    { id: 'b', ownerId: 'p2' },
    { id: 'c', ownerId: null },
  ];
  const members = [
    { id: 'p1', name: 'Anna' },
    { id: 'p2', name: 'Bruno' },
    { id: 'p3', name: 'Senza conti' },
  ];
  it('propone solo chi ha un conto', () => {
    expect(scopes(accounts, members).map((item) => item.label)).toEqual([
      'Anna',
      'Bruno',
      'Conti in comune',
    ]);
    expect(scopes(accounts.slice(0, 2), members)).toEqual([]);
    expect(inScope(accounts, 'di:p1').map((item) => item.id)).toEqual([
      'a',
      'a2',
    ]);
    expect(inScope(accounts, 'di:').map((item) => item.id)).toEqual(['c']);
    expect(inScope(accounts, '')).toHaveLength(4);
  });
  it('separa il denaro passato agli altri da quello fra conti propri', () => {
    const moved = (accountId: string, to: string | null, amount: number) => ({
      accountId,
      transferAccountId: to,
      amount,
    });
    const list = [
      moved('a', 'b', -300),
      moved('b', 'a', 300),
      moved('a', 'a2', -50),
      moved('a2', 'a', 50),
      moved('a', 'c', -20),
      moved('a2', 'b', 7),
      moved('a', null, -99),
    ];
    expect(exchanges(list, accounts, 'di:p1')).toEqual([
      { scope: 'di:p2', received: 7, given: 300 },
      { scope: 'di:', received: 0, given: 20 },
    ]);
    expect(exchanges(list, accounts, 'di:p2')).toEqual([
      { scope: 'di:p1', received: 300, given: 0 },
    ]);
  });
});

describe('figli', () => {
  const accounts = [
    { id: 'a', ownerId: 'p1' },
    { id: 'c', ownerId: null },
    { id: 'f', ownerId: 'f1', child: true },
  ];
  it('tiene il loro denaro fuori dalla famiglia', () => {
    const members = [
      { id: 'f1', name: 'Ada', child: true },
      { id: 'p1', name: 'Bruno' },
    ];
    expect(scopes(accounts, members).map((item) => item.label)).toEqual([
      'Bruno',
      'Conti in comune',
      'Ada',
    ]);
    expect(inScope(accounts, '').map((item) => item.id)).toEqual(['a', 'c']);
    expect(inScope(accounts, 'di:f1').map((item) => item.id)).toEqual(['f']);
  });
  it('conta per la famiglia solo il denaro passato ai figli', () => {
    const moved = (accountId: string, to: string, amount: number) => ({
      accountId,
      transferAccountId: to,
      amount,
    });
    const list = [
      moved('a', 'f', -50),
      moved('f', 'a', 50),
      moved('f', 'c', -10),
      moved('c', 'f', 10),
      moved('a', 'c', -99),
      moved('c', 'a', 99),
    ];
    expect(exchanges(list, accounts, '')).toEqual([
      { scope: 'di:f1', received: 10, given: 50 },
    ]);
    expect(exchanges(list, accounts.slice(0, 2), '')).toEqual([]);
  });
  it('a un figlio dice «famiglia», da qualunque conto arrivi il denaro', () => {
    const family = [...accounts, { id: 'g', ownerId: 'f2', child: true }];
    const people = [
      { value: 'di:p1', label: 'Bruno' },
      { value: 'di:', label: 'Conti in comune' },
      { value: 'di:f1', label: 'Ada' },
      { value: 'di:f2', label: 'Carlo' },
    ];
    const moved = (accountId: string, to: string, amount: number) => ({
      accountId,
      transferAccountId: to,
      amount,
    });
    const list = [
      moved('f', 'a', 50),
      moved('f', 'c', 20),
      moved('f', 'c', -10),
      moved('f', 'g', -5),
      moved('a', 'f', -50),
      moved('c', 'f', -20),
    ];
    const lines = (scope: string) =>
      exchangeLines(exchanges(list, family, scope), family, people, scope);
    expect(lines('di:f1')).toEqual([
      { label: 'Ricevuti dalla famiglia', cents: 70 },
      { label: 'Dati alla famiglia', cents: 10 },
      { label: 'Dati a Carlo', cents: 5 },
    ]);
    expect(lines('di:p1')).toEqual([{ label: 'Dati ad Ada', cents: 50 }]);
    expect(
      exchangeLines(
        [{ scope: 'di:', received: 3, given: 4 }],
        family,
        people,
        'di:p1',
      ),
    ).toEqual([
      { label: 'Ricevuti dai conti in comune', cents: 3 },
      { label: 'Dati ai conti in comune', cents: 4 },
    ]);
  });
  it('filtra le scadenze per conto, e per la famiglia le lascia tutte', () => {
    const due = [{ accountId: 'a' }, { accountId: 'c' }, { accountId: 'f' }];
    expect(onAccountsOf(due, accounts, '')).toEqual(due);
    expect(onAccountsOf(due, accounts, 'di:')).toEqual([{ accountId: 'c' }]);
    expect(onAccountsOf(due, accounts, 'di:f1')).toEqual([{ accountId: 'f' }]);
    expect(isChildScope(accounts, 'di:f1')).toBe(true);
    for (const scope of ['', 'di:', 'di:p1'])
      expect(isChildScope(accounts, scope)).toBe(false);
  });
});

describe('riepiloghi', () => {
  const list = [
    movement(-100_00, { categoryId: 'Luce' }),
    movement(-50_00, { categoryId: 'Casa' }),
    movement(20_00, { categoryId: 'Casa' }),
    movement(-30_00, { categoryId: 'Spesa', date: '2026-04-01' }),
    movement(-5_00),
    movement(1000_00),
    movement(-70_00, { transferId: 't' }),
    movement(-80_00, { excluded: true }),
    movement(-90_00, { categoryId: 'Giroconti' }),
  ];
  const counted = countedTransactions(list, categories);

  it('non conta trasferimenti ed esclusioni', () => {
    // I 20,00 accreditati in «Casa» sono un rimborso: riducono la spesa.
    expect(totals(counted, categories)).toEqual({
      income: 1000_00,
      expense: 165_00,
      net: 835_00,
    });
    expect(
      monthlyTotals(counted, periodMonths('2026'), categories)[3],
    ).toMatchObject({
      month: '2026-04',
      expense: 30_00,
    });
  });
  it('tiene a parte ciò che è eccezionale, anche solo in parte', () => {
    const items = [
      movement(-800_00, { exceptional: 800_00 }),
      movement(3000_00, { exceptional: 1000_00 }),
      movement(-10_00, { exceptional: 0 }),
      // La banca ha poi corretto l'importo.
      movement(-90_00, { exceptional: 95_00 }),
      movement(-70_00, { exceptional: 70_00, transferId: 't' }),
      movement(-80_00, { exceptional: 80_00, excluded: true }),
    ];
    const usual = countedTransactions(items, categories);
    const apart = exceptionalTransactions(items, categories);
    expect(usual.map((item) => item.amount)).toEqual([2000_00, -10_00]);
    expect(apart.map((item) => item.amount)).toEqual([
      -800_00, 1000_00, -90_00,
    ]);
    // Insieme tornano con il totale vero.
    expect(
      totals(countedTransactions(items, categories, true), categories).net,
    ).toBe(totals(usual, categories).net + totals(apart, categories).net);
  });
  it('accumula entrate e uscite giorno per giorno', () => {
    const items = [
      { amount: -10_00, date: '2026-05-01', categoryId: null },
      { amount: 50_00, date: '2026-05-03', categoryId: null },
      { amount: -5_00, date: '2026-05-03', categoryId: null },
      { amount: -99_00, date: '2026-05-04', categoryId: null },
    ];
    const range = { from: '2026-05-01', to: '2026-05-03' };
    expect(dailyProgress(items, range, categories)).toEqual({
      income: [0, 0, 50_00],
      expense: [10_00, 10_00, 15_00],
    });
    // Un rimborso fa scendere la linea delle uscite nel giorno in cui arriva.
    expect(
      dailyProgress(
        [
          { amount: -10_00, date: '2026-05-01', categoryId: 'Spesa' },
          { amount: 4_00, date: '2026-05-02', categoryId: 'Spesa' },
        ],
        range,
        categories,
      ),
    ).toEqual({ income: [0, 0, 0], expense: [10_00, 6_00, 6_00] });
  });
  it('tiene investimenti e debiti fuori dal saldo disponibile', () => {
    expect(
      balances([
        { kind: 'bank', balance: 1000_00 },
        { kind: 'card', balance: -100_00 },
        { kind: 'investment', balance: 500_00 },
        { kind: 'loan', balance: -2000_00 },
      ]),
    ).toEqual({ available: 900_00, net: -600_00 });
  });
  it('raggruppa le uscite e il flusso conserva il totale', () => {
    const slices = expensesByCategory(counted, categories);
    expect(slices.map((item) => [item.name, item.amount])).toEqual([
      ['Casa', 130_00],
      ['Spesa', 30_00],
      ['Senza categoria', 5_00],
    ]);
    expect(slices[0]!.children.map((item) => item.name)).toEqual([
      'Luce',
      'Casa (generale)',
    ]);
    expect(slices[1]!.children).toEqual([]);
    const flow = expenseFlow(slices);
    expect(flow.nodes[0]!.amount).toBe(165_00);
    expect(
      flow.links
        .filter((link) => link.source === 0)
        .reduce((sum, link) => sum + link.value, 0),
    ).toBe(165_00);
  });
  it('confronta il budget in vigore con lo speso netto, sottocategorie comprese', () => {
    const budgets = [
      { categoryId: 'Casa', month: '2026-01', amount: 100_00 },
      { categoryId: 'Casa', month: '2026-03', amount: 200_00 },
      { categoryId: 'Spesa', month: '2026-01', amount: 90_00 },
      { categoryId: 'Spesa', month: '2026-02', amount: 0 },
    ];
    expect(budgetProgress(budgets, counted, categories, '2026-03')).toEqual([
      { categoryId: 'Casa', name: 'Casa', budget: 200_00, spent: 130_00 },
    ]);
  });
  it('somma i budget dei mesi scelti, in proporzione ai giorni', () => {
    const budgets = [
      { categoryId: 'Spesa', month: '2026-03', amount: 310_00 },
      { categoryId: 'Spesa', month: '2026-04', amount: 300_00 },
    ];
    const progress = (period: string) =>
      budgetProgress(budgets, counted, categories, period).map(
        ({ budget, spent }) => [budget, spent],
      );
    expect(progress('2026-03-01_2026-04-30')).toEqual([[610_00, 30_00]]);
    // Gennaio e febbraio non hanno un budget.
    expect(progress('2026-01-01_2026-03-31')).toEqual([[310_00, 0]]);
    expect(progress('2026-03-22_2026-04-15')).toEqual([[250_00, 30_00]]);
  });
  describe('rimborsi e storni', () => {
    const budget = (amount: number) => [
      { categoryId: 'Spesa', month: '2026-01', amount },
    ];
    const spent = (items: Transaction[], period = '2026-03') =>
      budgetProgress(budget(200_00), items, categories, period)[0]!.spent;
    const named = (items: Transaction[]) =>
      expensesByCategory(items, categories).map((item) => [
        item.name,
        item.amount,
      ]);

    it('un rimborso riduce la spesa nello stesso modo in totali, categorie e budget', () => {
      const items = [
        movement(-100_00, { categoryId: 'Spesa' }),
        movement(40_00, { categoryId: 'Spesa' }),
      ];
      expect(totals(items, categories)).toEqual({
        income: 0,
        expense: 60_00,
        net: -60_00,
      });
      expect(named(items)).toEqual([['Spesa', 60_00]]);
      expect(spent(items)).toBe(60_00);
      expect(
        expenseFlow(expensesByCategory(items, categories)).nodes[0]!.amount,
      ).toBe(60_00);
    });
    it('uno storno in una categoria di entrate riduce le entrate, non è una spesa', () => {
      const items = [
        movement(1000_00, { categoryId: 'Stipendio' }),
        movement(-100_00, { categoryId: 'Stipendio' }),
      ];
      expect(totals(items, categories)).toMatchObject({
        income: 900_00,
        expense: 0,
      });
      expect(named(items)).toEqual([]);
    });
    it('senza categoria, o con una categoria che non c’è più, decide il segno', () => {
      expect(
        totals(
          [movement(30_00), movement(-5_00, { categoryId: 'Sparita' })],
          categories,
        ),
      ).toMatchObject({ income: 30_00, expense: 5_00 });
    });
    it('se i rimborsi superano le spese il netto resta visibile', () => {
      const items = [
        movement(-10_00, { categoryId: 'Spesa' }),
        movement(30_00, { categoryId: 'Spesa' }),
        movement(-50_00, { categoryId: 'Casa' }),
      ];
      expect(totals(items, categories).expense).toBe(30_00);
      expect(named(items)).toEqual([
        ['Casa', 50_00],
        ['Spesa', -20_00],
      ]);
      expect(spent(items)).toBe(-20_00);
      const flow = expenseFlow(expensesByCategory(items, categories));
      expect(flow.nodes.map((node) => node.name)).toEqual([
        'Totale uscite',
        'Casa',
      ]);
      expect(flow.nodes[0]!.amount).toBe(30_00);
      expect(flow.below).toEqual([{ name: 'Spesa', amount: -20_00 }]);
      expect(flow.links.every((link) => link.value > 0)).toBe(true);
    });
    it('un rimborso il mese dopo riduce quel mese', () => {
      const items = [
        movement(-100_00, { categoryId: 'Spesa' }),
        movement(40_00, { categoryId: 'Spesa', date: '2026-04-02' }),
      ];
      expect(
        monthlyTotals(items, ['2026-03', '2026-04'], categories).map(
          (item) => item.expense,
        ),
      ).toEqual([100_00, -40_00]);
      expect(spent(items, '2026-04')).toBe(-40_00);
    });
    it('la parte eccezionale segue la stessa regola', () => {
      const items = [
        movement(-800_00, { categoryId: 'Casa', exceptional: 800_00 }),
        movement(100_00, { categoryId: 'Casa', exceptional: 100_00 }),
      ];
      expect(
        totals(exceptionalTransactions(items, categories), categories),
      ).toEqual({ income: 0, expense: 700_00, net: -700_00 });
    });
    it('entrate meno uscite è la somma dei movimenti contati, in ogni vista', () => {
      const items = [
        movement(-100_00, { categoryId: 'Luce' }),
        movement(25_00, { categoryId: 'Luce', date: '2026-04-03' }),
        movement(-60_00, { categoryId: 'Spesa' }),
        movement(90_00, { categoryId: 'Spesa', date: '2026-05-01' }),
        movement(2000_00, { categoryId: 'Stipendio' }),
        movement(-150_00, { categoryId: 'Entrate', date: '2026-04-20' }),
        movement(12_00),
        movement(-7_00),
        movement(-300_00, { categoryId: 'Casa', exceptional: 100_00 }),
        movement(-70_00, { transferId: 't' }),
        movement(-90_00, { categoryId: 'Giroconti' }),
      ];
      const counted = countedTransactions(items, categories);
      const sum = totals(counted, categories);
      const net = counted.reduce((total, item) => total + item.amount, 0);
      expect(sum.net).toBe(net);
      // Uscite: Luce 75, Spesa −30, senza categoria 7, Casa 200.
      expect(sum).toMatchObject({ income: 1862_00, expense: 252_00 });
      const slices = expensesByCategory(counted, categories);
      expect(slices.reduce((total, item) => total + item.amount, 0)).toBe(
        sum.expense,
      );
      for (const slice of slices.filter((item) => item.children.length))
        expect(
          slice.children.reduce((total, item) => total + item.amount, 0),
        ).toBe(slice.amount);
      const months = monthlyTotals(counted, periodMonths('2026'), categories);
      for (const key of ['income', 'expense'] as const)
        expect(months.reduce((total, item) => total + item[key], 0)).toBe(
          sum[key],
        );
      const days = dailyProgress(
        counted,
        { from: '2026-01-01', to: '2026-12-31' },
        categories,
      );
      expect([days.income.at(-1), days.expense.at(-1)]).toEqual([
        sum.income,
        sum.expense,
      ]);
      // Le righe di «Entrate» e «Uscite» sono quelle dei due totali.
      const shown = (direction: 'income' | 'expense') =>
        totals(
          countedTransactions(
            filterTransactions(
              items,
              categories,
              [{ id: 'a1', ownerId: null }],
              {
                ...EMPTY_FILTER,
                direction,
              },
            ),
            categories,
          ),
          categories,
        )[direction];
      expect([shown('income'), shown('expense')]).toEqual([
        sum.income,
        sum.expense,
      ]);
    });
  });
  it('filtra per testo, tipo e categoria principale', () => {
    const accounts = [
      { id: 'a1', ownerId: 'p1' },
      { id: 'a2', ownerId: null },
    ];
    const filter = (extra: object) =>
      filterTransactions(list, categories, accounts, {
        ...EMPTY_FILTER,
        ...extra,
      }).length;
    expect(filter({ categoryId: 'Casa' })).toBe(3);
    expect(filter({ categoryId: 'none' })).toBe(3);
    expect(filter({ direction: 'transfer' })).toBe(1);
    // Il rimborso in «Casa» sta fra le uscite, con la spesa che riduce.
    expect(filter({ direction: 'income' })).toBe(1);
    expect(filter({ direction: 'expense' })).toBe(7);
    expect(filter({ query: 'demo 100,00' })).toBe(1);
    expect(filter({ period: '2026-04' })).toBe(1);
    expect(filter({ period: '2026-03-11_2026-04-15' })).toBe(1);
    expect(filter({ accountId: 'a1' })).toBe(9);
    expect(filter({ accountId: 'di:p1' })).toBe(9);
    expect(filter({ accountId: 'di:' })).toBe(0);
  });
});

describe('CSV', () => {
  const refs = {
    accounts: [{ id: 'a1', name: 'Conto; "Famiglia"' } as Account],
    categories,
    members: [{ id: 'm1', name: 'Anna', email: 'anna@example.com' } as Member],
  };
  it('esporta e rilegge gli stessi dati, senza formule eseguibili', () => {
    const item = movement(-1234_56, {
      time: '10:30',
      description: '=SOMMA(A1)',
      notes: 'prima riga\nseconda',
      categoryId: 'Luce',
      paidBy: 'm1',
      excluded: true,
      exceptional: 1000_00,
      event: '+Trasloco',
      childUse: 'loan',
    });
    const text = exportCsv([item], refs);
    expect(text).toContain(";'=SOMMA(A1);");
    expect(parseCashCsv(text)).toEqual([
      {
        id: item.id,
        date: item.date,
        time: '10:30',
        description: item.description,
        amount: item.amount,
        account: 'Conto; "Famiglia"',
        category: 'Casa › Luce',
        paidBy: 'anna@example.com',
        notes: item.notes,
        excluded: true,
        exceptional: 1000_00,
        event: '+Trasloco',
        childUse: 'loan',
        transferId: null,
      },
    ]);
  });
  it('calcola quanto resta da restituire a ogni figlio', () => {
    const accounts = [
      { id: 'a', ownerId: 'ada', child: true },
      { id: 'b', ownerId: 'bea', child: true },
      { id: 'c', ownerId: 'p1', child: false },
    ];
    const move = (
      date: string,
      accountId: string,
      amount: number,
      childUse: Transaction['childUse'],
    ) => ({ date: `2026-${date}`, accountId, amount, childUse });
    const moves = [
      // In ordine sparso, come arrivano.
      move('05-01', 'a', -70_00, 'loan'),
      move('01-10', 'a', -100_00, 'loan'),
      move('02-10', 'a', 60_00, 'repaid'),
      // Più del dovuto: il resto è suo, non un credito.
      move('03-10', 'a', 90_00, 'repaid'),
      move('06-01', 'a', 20_00, 'repaid'),
      move('06-02', 'a', -500_00, 'taken'),
      move('06-03', 'a', -500_00, 'own'),
      move('01-01', 'b', -10_00, 'loan'),
      move('01-01', 'b', 10_00, 'repaid'),
      move('01-01', 'c', -10_00, 'loan'),
    ];
    const debts = childDebts(moves, accounts);
    expect([...debts.keys()]).toEqual(['ada']);
    expect(debts.get('ada')).toMatchObject({ left: 50_00 });
    expect(debts.get('ada')!.moves).toHaveLength(2);
    const open = [
      move('04-01', 'a', 5_00, null),
      move('06-10', 'a', 6_00, null),
      move('06-10', 'b', 7_00, null),
      move('06-10', 'b', -8_00, null),
    ];
    expect(
      undecidedUses([...moves, ...open], accounts).map((item) => item.amount),
    ).toEqual([6_00, -8_00]);
  });
  it('accetta un file scritto a mano e segnala la riga sbagliata', () => {
    expect(
      parseCashCsv('Data;Descrizione;Importo\n05/03/2026;Pane;-2,40')[0],
    ).toMatchObject({
      date: '2026-03-05',
      amount: -240,
    });
    expect(() =>
      parseCashCsv('Data;Descrizione;Importo\n2026-03-05;Pane;due'),
    ).toThrow('Riga 2: importo');
    expect(() => parseCashCsv('Data;Descrizione\n')).toThrow('Importo');
  });
});

describe('righe della banca non importate', () => {
  it('le conta per motivo, con il singolare giusto', () => {
    expect(skippedText({})).toBe('');
    expect(skippedText({ currency: 1 })).toBe(
      '1 movimento non importato: 1 non in euro.',
    );
    expect(skippedText({ currency: 2, shape: 1, sign: 1 })).toBe(
      '4 movimenti non importati: 2 non in euro, 2 che Cash non sa leggere.',
    );
  });
});

describe('aggiornamenti fermi', () => {
  it('conta i giorni dall’ultima lettura riuscita', () => {
    expect(staleDays('2027-01-01 05:15:00', '2027-01-05')).toBe(4);
    expect(staleDays('2027-01-05 05:15:00', '2027-01-05')).toBe(0);
  });

  it('il lavoro del mattino è in ritardo dopo un giorno e mezzo', () => {
    const now = new Date('2027-01-05T12:00:00Z');
    expect(dailyLate(null, now)).toBe(false);
    expect(dailyLate('2027-01-05 05:15:00', now)).toBe(false);
    expect(dailyLate('2027-01-04 05:15:00', now)).toBe(false);
    expect(dailyLate('2027-01-03 23:00:00', now)).toBe(true);
  });

  it('oltre 89 giorni la banca non dà più i movimenti che mancano', () => {
    expect(lostDays('2026-10-08', '2027-01-05')).toBe(0);
    expect(lostDays('2026-10-01', '2027-01-05')).toBe(7);
    expect(lostDays(null, '2027-01-05')).toBe(0);
  });
});

describe('quota capitale di una rata', () => {
  it('la legge con e senza separatori', () => {
    const capital = (text: string) =>
      writtenCapital(`Rata mutuo quota capitale ${text} quota interessi 1000`);
    // Solo cifre: sono già centesimi.
    expect(capital('25000')).toBe(250_00);
    expect(capital('250,00')).toBe(250_00);
    expect(capital(': € 250,00.')).toBe(250_00);
    expect(capital('1.250,00')).toBe(1250_00);
    expect(capital('1250,00')).toBe(1250_00);
    expect(capital('1.250')).toBe(1250_00);
    expect(writtenCapital('Rata mutuo')).toBeUndefined();
  });
});

describe('tempi massimi delle richieste', () => {
  it('dà più tempo a banche, importazioni e scontrini', () => {
    const seconds = (method: string, path: string) =>
      timeoutFor(method, path) / 1000;
    expect(seconds('GET', '/bootstrap?from=2026-01-01&to=2026-12-31')).toBe(30);
    expect(seconds('POST', '/transactions')).toBe(60);
    expect(seconds('POST', '/receipts/scan')).toBe(90);
    expect(seconds('GET', '/bank/institutions?country=IT')).toBe(120);
    expect(seconds('POST', '/imports')).toBe(180);
    expect(seconds('POST', '/bank/sync')).toBe(300);
    expect(seconds('POST', '/bank/history')).toBe(300);
  });
  it('dopo una scrittura senza risposta non invita a riprovare alla cieca', () => {
    expect(lateMessage('GET')).toBe('Cash non risponde. Riprova.');
    expect(lateMessage('POST')).toContain('potrebbe essere già salvata');
    expect(lateMessage('PUT', true)).toContain('potrebbe essere già salvata');
    expect(lateMessage('GET', true)).toContain('non è arrivata intera');
  });
});
