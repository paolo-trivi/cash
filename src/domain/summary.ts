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

export type Flow = 'income' | 'expense';
/**
 * Da che parte conta un movimento. Lo decide la categoria principale: in una
 * di spesa un accredito è un rimborso e riduce la spesa; in una di entrate un
 * addebito è uno storno e riduce le entrate. Senza categoria decide il segno.
 * Chi somma fa sempre `entrate += importo` oppure `uscite -= importo`, così
 * entrate meno uscite resta la somma dei movimenti.
 */
export function flowOf(
  categories: Category[],
): (item: Pick<Transaction, 'amount' | 'categoryId'>) => Flow {
  const byId = new Map(categories.map((item) => [item.id, item]));
  return ({ amount, categoryId }) => {
    const category = categoryId ? byId.get(categoryId) : undefined;
    const root =
      (category?.parentId ? byId.get(category.parentId) : undefined) ??
      category;
    if (!root) return amount > 0 ? 'income' : 'expense';
    return root.income ? 'income' : 'expense';
  };
}

/** Il nome di un movimento che va contro il verso della sua categoria. */
export function reversalOf(
  categories: Category[],
  item: Pick<Transaction, 'amount' | 'categoryId'>,
): 'Rimborso' | 'Storno' | null {
  const flow = flowOf(categories)(item);
  if (flow === 'expense' && item.amount > 0) return 'Rimborso';
  return flow === 'income' && item.amount < 0 ? 'Storno' : null;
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
type Counted = Pick<Transaction, 'amount' | 'categoryId'>;
/** `expense` è positivo: quanto si è speso, al netto dei rimborsi. */
export function totals(
  transactions: Counted[],
  categories: Category[],
): Totals {
  const flow = flowOf(categories);
  let income = 0;
  let expense = 0;
  for (const item of transactions)
    if (flow(item) === 'income') income += item.amount;
    else expense -= item.amount;
  return { income, expense, net: income - expense };
}

/** I movimenti fra due date comprese. */
export const inRange = <T extends Pick<Transaction, 'date'>>(
  transactions: T[],
  { from, to }: DateRange,
): T[] => transactions.filter((item) => item.date >= from && item.date <= to);

/** Entrate e uscite accumulate giorno per giorno. */
export function dailyProgress(
  transactions: (Counted & Pick<Transaction, 'date'>)[],
  { from, to }: DateRange,
  categories: Category[],
): { income: number[]; expense: number[] } {
  const flow = flowOf(categories);
  const income = Array<number>(daysBetween(from, to) + 1).fill(0);
  const expense = [...income];
  for (const item of inRange(transactions, { from, to })) {
    const day = daysBetween(from, item.date);
    if (flow(item) === 'income') income[day]! += item.amount;
    else expense[day]! -= item.amount;
  }
  for (const series of [income, expense])
    for (let day = 1; day < series.length; day++)
      series[day]! += series[day - 1]!;
  return { income, expense };
}

export const monthlyTotals = (
  transactions: (Counted & Pick<Transaction, 'date'>)[],
  months: string[],
  categories: Category[],
): (Totals & { month: string })[] =>
  months.map((month) => ({
    month,
    ...totals(
      transactions.filter((item) => item.date.startsWith(month)),
      categories,
    ),
  }));

export interface Slice {
  id: string;
  name: string;
  amount: number;
  count: number;
  children: Slice[];
}

/**
 * Uscite per categoria principale, con le sottocategorie, dalla più alta. I
 * rimborsi le riducono: se in un periodo superano le spese, la voce è negativa
 * e resta in fondo, perché la somma delle voci sia il totale delle uscite.
 */
export function expensesByCategory(
  transactions: Transaction[],
  categories: Category[],
): Slice[] {
  const flow = flowOf(categories);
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
    if (flow(item) !== 'expense' || !item.amount) continue;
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

/**
 * La base delle percentuali: la somma delle sole voci positive. Con una voce
 * negativa (più rimborsi che spese) il totale è più basso delle altre voci
 * messe insieme, e le quote supererebbero il 100%.
 */
export const shareBase = (slices: Slice[]): number =>
  slices.reduce((sum, item) => sum + Math.max(0, item.amount), 0);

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
  const flow = flowOf(categories);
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
        if (
          item.categoryId &&
          included.has(item.categoryId) &&
          flow(item) === 'expense'
        )
          sum.net -= item.amount;
    }
  }
  return [...sums]
    .map(([categoryId, { budget, net }]) => ({
      categoryId,
      name: categoryLabel(categories, categoryId),
      budget: Math.max(1, Math.round(budget)),
      // Lo stesso «speso» di totali e categorie, anche quando è negativo.
      spent: net,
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
  const flow = flowOf(categories);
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
    // «Uscite» comprende i rimborsi: la somma delle righe è il totale sopra.
    if (
      (filter.direction === 'expense' || filter.direction === 'income') &&
      (item.transferId || flow(item) !== filter.direction)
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

/**
 * Totale → categorie → sottocategorie, per il grafico dei flussi. Un nastro non
 * può avere spessore zero o negativo: le voci in cui i rimborsi superano le
 * spese stanno in `below`, da elencare sotto. Il totale resta quello vero.
 */
export function expenseFlow(slices: Slice[]) {
  const nodes = [
    {
      name: 'Totale uscite',
      amount: slices.reduce((sum, item) => sum + item.amount, 0),
    },
  ];
  const links: { source: number; target: number; value: number }[] = [];
  const below: { name: string; amount: number }[] = [];
  for (const group of slices) {
    if (group.amount <= 0) {
      below.push({ name: group.name, amount: group.amount });
      continue;
    }
    const index = nodes.push({ name: group.name, amount: group.amount }) - 1;
    links.push({ source: 0, target: index, value: group.amount });
    for (const child of group.children)
      if (child.amount > 0)
        links.push({
          source: index,
          target: nodes.push({ name: child.name, amount: child.amount }) - 1,
          value: child.amount,
        });
      else
        below.push({
          name: `${group.name} › ${child.name}`,
          amount: child.amount,
        });
  }
  return { nodes, links, below };
}
