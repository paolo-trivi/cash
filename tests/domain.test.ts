import { describe, expect, it } from 'vitest';
import { exportCsv, parseCashCsv } from '../src/domain/csv';
import {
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
import { eur, parseEuro, plainEuro } from '../src/domain/money';
import { matchRule } from '../src/domain/rules';
import {
  balances,
  budgetProgress,
  countedTransactions,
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
): Category => ({
  id,
  name: id,
  parentId,
  icon: null,
  excluded,
});
const categories = [
  category('Casa'),
  category('Luce', 'Casa'),
  category('Spesa'),
  category('Giroconti', null, true),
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
  createdBy: 'm1',
  transferId: null,
  imported: false,
  synced: false,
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
    expect(totals(counted)).toEqual({
      income: 1020_00,
      expense: 185_00,
      net: 835_00,
    });
    expect(monthlyTotals(counted, 2026)[3]).toMatchObject({
      month: '2026-04',
      expense: 30_00,
    });
  });
  it('accumula entrate e uscite giorno per giorno', () => {
    const items = [
      { amount: -10_00, date: '2026-05-01' },
      { amount: 50_00, date: '2026-05-03' },
      { amount: -5_00, date: '2026-05-03' },
      { amount: -99_00, date: '2026-05-04' },
    ];
    expect(dailyProgress(items, '2026-05-03')).toEqual({
      income: [0, 0, 50_00],
      expense: [10_00, 10_00, 15_00],
    });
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
      ['Casa', 150_00],
      ['Spesa', 30_00],
      ['Senza categoria', 5_00],
    ]);
    expect(slices[0]!.children.map((item) => item.name)).toEqual([
      'Luce',
      'Casa (generale)',
    ]);
    expect(slices[1]!.children).toEqual([]);
    const flow = expenseFlow(slices);
    expect(flow.nodes[0]!.amount).toBe(185_00);
    expect(
      flow.links
        .filter((link) => link.source === 0)
        .reduce((sum, link) => sum + link.value, 0),
    ).toBe(185_00);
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
  it('filtra per testo, tipo e categoria principale', () => {
    const filter = (extra: object) =>
      filterTransactions(list, categories, { ...EMPTY_FILTER, ...extra })
        .length;
    expect(filter({ categoryId: 'Casa' })).toBe(3);
    expect(filter({ categoryId: 'none' })).toBe(3);
    expect(filter({ direction: 'transfer' })).toBe(1);
    expect(filter({ direction: 'income' })).toBe(2);
    expect(filter({ query: 'demo 100,00' })).toBe(1);
    expect(filter({ month: '2026-04' })).toBe(1);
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
        transferId: null,
      },
    ]);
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
