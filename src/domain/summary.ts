import type { Account, Budget, Category, Transaction } from './model';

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
export function countedTransactions(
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

/** Entrate e uscite accumulate giorno per giorno, dal primo del mese a `last`. */
export function dailyProgress(
  transactions: Pick<Transaction, 'amount' | 'date'>[],
  last: string,
): { income: number[]; expense: number[] } {
  const income: number[] = [];
  const expense: number[] = [];
  for (let day = 1; day <= Number(last.slice(8)); day++) {
    const date = `${last.slice(0, 8)}${String(day).padStart(2, '0')}`;
    const { income: gained, expense: spent } = totals(
      transactions.filter((item) => item.date === date),
    );
    income.push((income.at(-1) ?? 0) + gained);
    expense.push((expense.at(-1) ?? 0) + spent);
  }
  return { income, expense };
}

export const monthlyTotals = (
  transactions: Pick<Transaction, 'amount' | 'date'>[],
  year: number,
): (Totals & { month: string })[] =>
  Array.from({ length: 12 }, (_, index) => {
    const month = `${year}-${String(index + 1).padStart(2, '0')}`;
    return {
      month,
      ...totals(transactions.filter((item) => item.date.startsWith(month))),
    };
  });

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
 * Speso netto del mese contro il budget: i rimborsi nella categoria riducono
 * lo speso, e una categoria principale comprende le sue sottocategorie.
 */
export function budgetProgress(
  budgets: Budget[],
  counted: Transaction[],
  categories: Category[],
  month: string,
): BudgetProgress[] {
  const inMonth = counted.filter((item) => item.date.startsWith(month));
  return [...budgetsFor(budgets, month)]
    .map(([categoryId, budget]) => {
      const included = new Set([
        categoryId,
        ...categories
          .filter((item) => item.parentId === categoryId)
          .map((item) => item.id),
      ]);
      const net = inMonth
        .filter((item) => item.categoryId && included.has(item.categoryId))
        .reduce((sum, item) => sum - item.amount, 0);
      return {
        categoryId,
        name: categoryLabel(categories, categoryId),
        budget,
        spent: Math.max(0, net),
      };
    })
    .sort((a, b) => b.spent / b.budget - a.spent / a.budget);
}

export interface TransactionFilter {
  query: string;
  month: string;
  accountId: string;
  categoryId: string;
  memberId: string;
  direction: '' | 'expense' | 'income' | 'transfer';
}
export const EMPTY_FILTER: TransactionFilter = {
  query: '',
  month: '',
  accountId: '',
  categoryId: '',
  memberId: '',
  direction: '',
};

export function filterTransactions(
  transactions: Transaction[],
  categories: Category[],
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
  return transactions.filter((item) => {
    if (filter.month && !item.date.startsWith(filter.month)) return false;
    if (filter.accountId && item.accountId !== filter.accountId) return false;
    if (filter.memberId && item.paidBy !== filter.memberId) return false;
    if (filter.direction === 'transfer' && !item.transferId) return false;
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
      `${item.description} ${item.notes} ${categoryLabel(categories, item.categoryId)} ${amount} ${amount.replace('.', ',')}`,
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
