import type { Account, Member, Transaction } from './model';

/**
 * Di chi sono i conti da guardare: vuoto per tutta la famiglia, altrimenti
 * `di:` e l'id della persona. Senza id sono i conti di tutti, «Comuni». Il
 * denaro dei figli è loro: la famiglia non lo comprende.
 */
export type Scope = string;
export const FAMILY: Scope = '';
export const SHARED: Scope = 'di:';
export const scopeOf = (ownerId: string | null): Scope =>
  SHARED + (ownerId ?? '');
type Owned = Pick<Account, 'id' | 'ownerId'> & Partial<Pick<Account, 'child'>>;

/**
 * Le persone con un conto, «Comuni» se serve e in fondo i figli; con una sola,
 * nessuna scelta.
 */
export function scopes(
  accounts: Pick<Account, 'ownerId'>[],
  members: (Pick<Member, 'id' | 'name'> & Partial<Pick<Member, 'child'>>)[],
): { value: Scope; label: string }[] {
  const owners = new Set(accounts.map((item) => item.ownerId));
  if (owners.size < 2) return [];
  const people = (child: boolean) =>
    members
      .filter((item) => owners.has(item.id) && Boolean(item.child) === child)
      .map((item) => ({ value: scopeOf(item.id), label: item.name }));
  return [
    ...people(false),
    ...(owners.has(null) ? [{ value: SHARED, label: 'Comuni' }] : []),
    ...people(true),
  ];
}

/** I conti scelti: della famiglia, di una persona o quello con questo id. */
export const inScope = <T extends Owned>(accounts: T[], scope: Scope): T[] =>
  scope
    ? accounts.filter(
        (item) => item.id === scope || scopeOf(item.ownerId) === scope,
      )
    : accounts.filter((item) => !item.child);

export interface Exchange {
  scope: Scope;
  received: number;
  given: number;
}
/**
 * Il denaro passato fra i conti di una persona e quelli degli altri in
 * famiglia. Nei totali non c'è; fra conti della stessa persona non è passato a
 * nessuno. Per tutta la famiglia, è quello passato ai figli.
 */
export function exchanges(
  transactions: Pick<
    Transaction,
    'accountId' | 'transferAccountId' | 'amount'
  >[],
  accounts: Owned[],
  scope: Scope,
): Exchange[] {
  const owner = new Map(
    accounts.map((item) => [
      item.id,
      scope === FAMILY && !item.child ? FAMILY : scopeOf(item.ownerId),
    ]),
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
