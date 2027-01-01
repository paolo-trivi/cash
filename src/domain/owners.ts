import type { Account, Member, Transaction } from './model';

/**
 * Di chi sono i conti da guardare: vuoto per tutta la famiglia, altrimenti
 * `di:` e l'id della persona. Senza id sono i conti di tutti, «Comuni».
 */
export type Scope = string;
export const FAMILY: Scope = '';
export const SHARED: Scope = 'di:';
const scopeOf = (ownerId: string | null): Scope => SHARED + (ownerId ?? '');

/** Le persone con un conto, e «Comuni» se serve; con una sola, nessuna scelta. */
export function scopes(
  accounts: Pick<Account, 'ownerId'>[],
  members: Pick<Member, 'id' | 'name'>[],
): { value: Scope; label: string }[] {
  const owners = new Set(accounts.map((item) => item.ownerId));
  if (owners.size < 2) return [];
  return [
    ...members
      .filter((item) => owners.has(item.id))
      .map((item) => ({ value: scopeOf(item.id), label: item.name })),
    ...(owners.has(null) ? [{ value: SHARED, label: 'Comuni' }] : []),
  ];
}

/** I conti scelti: di una persona, oppure quello con questo id. */
export const inScope = <T extends Pick<Account, 'id' | 'ownerId'>>(
  accounts: T[],
  scope: Scope,
): T[] =>
  scope
    ? accounts.filter(
        (item) => item.id === scope || scopeOf(item.ownerId) === scope,
      )
    : accounts;

export interface Exchange {
  scope: Scope;
  received: number;
  given: number;
}
/**
 * Il denaro passato fra i conti di una persona e quelli degli altri in
 * famiglia. Nei totali non c'è; fra conti della stessa persona non è passato a
 * nessuno.
 */
export function exchanges(
  transactions: Pick<
    Transaction,
    'accountId' | 'transferAccountId' | 'amount'
  >[],
  accounts: Pick<Account, 'id' | 'ownerId'>[],
  scope: Scope,
): Exchange[] {
  const owner = new Map(
    accounts.map((item) => [item.id, scopeOf(item.ownerId)]),
  );
  const others = new Map<Scope, Exchange>();
  for (const item of transactions) {
    const other = owner.get(item.transferAccountId ?? '');
    if (!other || other === scope || owner.get(item.accountId) !== scope)
      continue;
    const sum = others.get(other) ?? { scope: other, received: 0, given: 0 };
    others.set(other, sum);
    if (item.amount > 0) sum.received += item.amount;
    else sum.given -= item.amount;
  }
  return [...others.values()];
}
