import type { DateRange } from './dates';
import type { Account, Budget, Category, Transaction } from './model';
import { inScope } from './owners';
import {
  daysBetween,
  parsePeriod,
  type Period,
  periodMonths,
  periodRange,
} from './periods';

export const UNCATEGORIZED = 'none';

export interface CategoryNode extends Category {
  children: Category[];
}
export function categoryTree(categories: Category[]): CategoryNode[] {
  const sorted = [...categories].sort((a, b) =>
    a.name.localeCompare(b.name, 'it'),
  );
  return sorted
    .filter((category) => !category.parentId)
    .map((category) => ({
      ...category,
      children: sorted.filter((child) => child.parentId === category.id),
    }));
}

export function categoryLabel(
  categories: Category[],
  id: string | null,
): string {
  const category = categories.find((item) => item.id === id);
  if (!category) return 'Senza categoria';
  const parent = categories.find((item) => item.id === category.parentId);
  return parent ? `${parent.name} › ${category.name}` : category.name;
}

/** Trasferimenti, movimenti esclusi e categorie escluse non fanno totale. */
function countable(
  transactions: Transaction[],
  categories: Category[],
): Transaction[] {
  const excluded = new Set(
    categories.filter((item) => item.excluded).map((item) => item.id),
  );
  for (const item of categories)
    if (item.parentId && excluded.has(item.parentId)) excluded.add(item.id);
  return transactions.filter(
    (item) =>
      !item.transferId &&
      !item.excluded &&
      !(item.categoryId && excluded.has(item.categoryId)),
  );
}

/** La parte eccezionale, con il segno del movimento. */
const exceptionalPart = ({
  amount,
  exceptional,
}: Pick<Transaction, 'amount' | 'exceptional'>): number =>
  // La banca può correggere l'importo dopo la scelta.
  Math.sign(amount) * Math.min(exceptional ?? 0, Math.abs(amount));

/**
 * I movimenti dei totali. La parte eccezionale non c'è: con poco storico, un
 * solo acquisto grande cambierebbe medie, confronti e budget.
 */
export const countedTransactions = (
  transactions: Transaction[],
  categories: Category[],
  withExceptional = false,
): Transaction[] =>
  countable(transactions, categories).flatMap((item) => {
    const part = withExceptional ? 0 : exceptionalPart(item);
    if (!part) return [item];
    return part === item.amount
      ? []
      : [{ ...item, amount: item.amount - part }];
  });

/** Solo la parte eccezionale di ogni movimento, da mostrare a parte. */
export const exceptionalTransactions = (
  transactions: Transaction[],
  categories: Category[],
): Transaction[] =>
  countable(transactions, categories).flatMap((item) => {
    const amount = exceptionalPart(item);
    return amount ? [{ ...item, amount }] : [];
  });

/**
 * `available` è il denaro che si può spendere; `net` è il patrimonio, con il
 * valore degli investimenti e i debiti ancora da restituire (negativi).
 */
export function balances(accounts: Pick<Account, 'kind' | 'balance'>[]) {
  let available = 0;
  let net = 0;
  for (const { kind, balance } of accounts) {
    net += balance;
    if (kind !== 'investment' && kind !== 'loan') available += balance;
  }
  return { available, net };
}

export interface Totals {
  income: number;
  expense: number;
  net: number;
}
/** `expense` è positivo: quanto si è speso. */
export function totals(transactions: Pick<Transaction, 'amount'>[]): Totals {
  let income = 0;
  let expense = 0;
  for (const { amount } of transactions)
    if (amount > 0) income += amount;
    else expense -= amount;
  return { income, expense, net: income - expense };
}

/** I movimenti fra due date comprese. */
export const inRange = <T extends Pick<Transaction, 'date'>>(
  transactions: T[],
  { from, to }: DateRange,
): T[] => transactions.filter((item) => item.date >= from && item.date <= to);

/** Entrate e uscite accumulate giorno per giorno. */
export function dailyProgress(
  transactions: Pick<Transaction, 'amount' | 'date'>[],
  { from, to }: DateRange,
): { income: number[]; expense: number[] } {
  const income = Array<number>(daysBetween(from, to) + 1).fill(0);
  const expense = [...income];
  for (const { amount, date } of inRange(transactions, { from, to })) {
    const day = daysBetween(from, date);
    if (amount > 0) income[day]! += amount;
    else expense[day]! -= amount;
  }
  for (const series of [income, expense])
    for (let day = 1; day < series.length; day++)
      series[day]! += series[day - 1]!;
  return { income, expense };
}

export const monthlyTotals = (
  transactions: Pick<Transaction, 'amount' | 'date'>[],
  months: string[],
): (Totals & { month: string })[] =>
  months.map((month) => ({
    month,
    ...totals(transactions.filter((item) => item.date.startsWith(month))),
  }));

export interface Slice {
  id: string;
  name: string;
  amount: number;
  count: number;
  children: Slice[];
}

/** Uscite per categoria principale, con le sottocategorie, dalla più alta. */
export function expensesByCategory(
  transactions: Transaction[],
  categories: Category[],
): Slice[] {
  const byId = new Map(categories.map((item) => [item.id, item]));
  const groups = new Map<string, Slice>();
  const slice = (into: Map<string, Slice>, id: string, name: string) => {
    let entry = into.get(id);
    if (!entry)
      into.set(id, (entry = { id, name, amount: 0, count: 0, children: [] }));
    return entry;
  };
  const children = new Map<string, Map<string, Slice>>();
  for (const item of transactions) {
    if (item.amount >= 0) continue;
    const category = item.categoryId ? byId.get(item.categoryId) : undefined;
    const parent = category?.parentId ? byId.get(category.parentId) : undefined;
    const root = parent ?? category;
    const group = slice(
      groups,
      root?.id ?? UNCATEGORIZED,
      root?.name ?? 'Senza categoria',
    );
    group.amount -= item.amount;
    group.count++;
    if (!category) continue;
    const own = children.get(group.id) ?? new Map<string, Slice>();
    children.set(group.id, own);
    const child = slice(
      own,
      category.id,
      parent ? category.name : `${category.name} (generale)`,
    );
    child.amount -= item.amount;
    child.count++;
  }
  const descending = (a: Slice, b: Slice) =>
    b.amount - a.amount || a.name.localeCompare(b.name, 'it');
  return [...groups.values()].sort(descending).map((group) => {
    const own = [...(children.get(group.id)?.values() ?? [])];
    return {
      ...group,
      // Una sola voce «generale» ripeterebbe la categoria.
      children:
        own.length === 1 && own[0]!.id === group.id ? [] : own.sort(descending),
    };
  });
}

/** Il budget in vigore nel mese per ogni categoria; zero vuol dire nessuno. */
function budgetsFor(budgets: Budget[], month: string): Map<string, number> {
  const current = new Map<string, Budget>();
  for (const budget of budgets)
    if (
      budget.month <= month &&
      budget.month >= (current.get(budget.categoryId)?.month ?? '')
    )
      current.set(budget.categoryId, budget);
  return new Map(
    [...current.values()]
      .filter((budget) => budget.amount > 0)
      .map((budget) => [budget.categoryId, budget.amount]),
  );
}

export interface BudgetProgress {
  categoryId: string;
  name: string;
  budget: number;
  spent: number;
}
/**
 * Speso netto del periodo contro il budget: i rimborsi nella categoria riducono
 * lo speso, e una categoria principale comprende le sue sottocategorie. Contano
 * i mesi che hanno un budget; di un mese preso in parte, la quota dei giorni.
 */
export function budgetProgress(
  budgets: Budget[],
  counted: Transaction[],
  categories: Category[],
  period: Period,
): BudgetProgress[] {
  const range = periodRange(period);
  const sums = new Map<string, { budget: number; net: number }>();
  for (const month of periodMonths(period)) {
    const whole = periodRange(month);
    const part = {
      from: range.from > whole.from ? range.from : whole.from,
      to: range.to < whole.to ? range.to : whole.to,
    };
    const share =
      (daysBetween(part.from, part.to) + 1) /
      (daysBetween(whole.from, whole.to) + 1);
    const inMonth = inRange(counted, part);
    for (const [categoryId, budget] of budgetsFor(budgets, month)) {
      const included = new Set([
        categoryId,
        ...categories
          .filter((item) => item.parentId === categoryId)
          .map((item) => item.id),
      ]);
      const sum = sums.get(categoryId) ?? { budget: 0, net: 0 };
      sums.set(categoryId, sum);
      sum.budget += budget * share;
      for (const item of inMonth)
        if (item.categoryId && included.has(item.categoryId))
          sum.net -= item.amount;
    }
  }
  return [...sums]
    .map(([categoryId, { budget, net }]) => ({
      categoryId,
      name: categoryLabel(categories, categoryId),
      budget: Math.max(1, Math.round(budget)),
      spent: Math.max(0, net),
    }))
    .sort((a, b) => b.spent / b.budget - a.spent / a.budget);
}

export interface TransactionFilter {
  query: string;
  /** Un periodo; vuoto per tutti i movimenti. */
  period: Period;
  /** Un conto o quelli di una persona; vuoto per la famiglia, senza i figli. */
  accountId: string;
  categoryId: string;
  memberId: string;
  /** `hint`: i giroconti proposti, ancora da confermare. */
  direction: '' | 'expense' | 'income' | 'transfer' | 'exceptional' | 'hint';
}
export const EMPTY_FILTER: TransactionFilter = {
  query: '',
  period: '',
  accountId: '',
  categoryId: '',
  memberId: '',
  direction: '',
};

export function filterTransactions(
  transactions: Transaction[],
  categories: Category[],
  accounts: (Pick<Account, 'id' | 'ownerId'> &
    Partial<Pick<Account, 'child'>>)[],
  filter: TransactionFilter,
): Transaction[] {
  const fold = (text: string) =>
    text.normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase('it');
  const words = fold(filter.query).split(/\s+/).filter(Boolean);
  const included = new Set([
    filter.categoryId,
    ...categories
      .filter((item) => item.parentId === filter.categoryId)
      .map((item) => item.id),
  ]);
  const range = parsePeriod(filter.period);
  const chosen = new Set(
    inScope(accounts, filter.accountId).map((item) => item.id),
  );
  return transactions.filter((item) => {
    if (range && (item.date < range.from || item.date > range.to)) return false;
    if (!chosen.has(item.accountId)) return false;
    if (filter.memberId && item.paidBy !== filter.memberId) return false;
    if (filter.direction === 'transfer' && !item.transferId) return false;
    if (filter.direction === 'hint' && !item.hintId) return false;
    if (
      filter.direction === 'exceptional' &&
      (item.transferId || item.excluded || !item.exceptional)
    )
      return false;
    if (
      (filter.direction === 'expense' || filter.direction === 'income') &&
      (item.transferId || item.amount > 0 !== (filter.direction === 'income'))
    )
      return false;
    if (filter.categoryId === UNCATEGORIZED) {
      if (item.categoryId || item.transferId) return false;
    } else if (
      filter.categoryId &&
      !(item.categoryId && included.has(item.categoryId))
    )
      return false;
    if (!words.length) return true;
    const amount = (Math.abs(item.amount) / 100).toFixed(2);
    const text = fold(
      `${item.description} ${item.notes} ${item.event ?? ''} ${categoryLabel(categories, item.categoryId)} ${amount} ${amount.replace('.', ',')}`,
    );
    return words.every((word) => text.includes(word));
  });
}

/** Totale → categorie → sottocategorie, per il grafico dei flussi. */
export function expenseFlow(slices: Slice[]) {
  const nodes = [
    {
      name: 'Totale uscite',
      amount: slices.reduce((sum, item) => sum + item.amount, 0),
    },
  ];
  const links: { source: number; target: number; value: number }[] = [];
  for (const group of slices) {
    const index = nodes.push({ name: group.name, amount: group.amount }) - 1;
    links.push({ source: 0, target: index, value: group.amount });
    for (const child of group.children)
      links.push({
        source: index,
        target: nodes.push({ name: child.name, amount: child.amount }) - 1,
        value: child.amount,
      });
  }
  return { nodes, links };
}
