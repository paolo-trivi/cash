import type { Account, Member, Transaction } from './model';

/**
 * Di chi sono i conti da guardare: vuoto per tutta la famiglia, altrimenti
 * `di:` e l'id della persona. Senza id sono i «Conti in comune», di
 * tutti. Il denaro dei figli è loro: la famiglia non lo comprende.
 */
export type Scope = string;
export const FAMILY: Scope = '';
export const SHARED: Scope = 'di:';
export const scopeOf = (ownerId: string | null): Scope =>
  SHARED + (ownerId ?? '');
/** «Conti di Giulia», «Conti in comune»: il nome di una vista, per intero. */
export const scopeTitle = ({
  value,
  label,
}: {
  value: Scope;
  label: string;
}): string => (value === SHARED ? label : `Conti di ${label}`);
type Owned = Pick<Account, 'id' | 'ownerId'> & Partial<Pick<Account, 'child'>>;

/**
 * Le persone con un conto, «Conti in comune» se serve e in fondo i figli; con una sola,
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
    ...(owners.has(null) ? [{ value: SHARED, label: 'Conti in comune' }] : []),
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

/** Vero se si guardano i soldi di un figlio. */
export const isChildScope = (accounts: Owned[], scope: Scope): boolean =>
  scope !== FAMILY &&
  accounts.some((item) => item.child && scopeOf(item.ownerId) === scope);

/**
 * Ciò che passa da un conto della vista, per esempio le scadenze. Per tutta la
 * famiglia ci sono anche quelle dei figli: la pagina le tiene a parte.
 */
export function onAccountsOf<T extends Pick<Transaction, 'accountId'>>(
  items: T[],
  accounts: Owned[],
  scope: Scope,
): T[] {
  if (scope === FAMILY) return items;
  const ids = new Set(inScope(accounts, scope).map((item) => item.id));
  return items.filter((item) => ids.has(item.accountId));
}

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

/**
 * Gli stessi passaggi in parole: «Ricevuti da Marco», «Dati ai conti in
 * comune». Per un figlio chi dà è la famiglia, da qualunque conto arrivi.
 */
export function exchangeLines(
  list: Exchange[],
  accounts: Owned[],
  people: { value: Scope; label: string }[],
  scope: Scope,
): { label: string; cents: number }[] {
  const ofChild = isChildScope(accounts, scope);
  const sums = new Map<string, number>();
  const add = (label: string, cents: number) => {
    if (cents) sums.set(label, (sums.get(label) ?? 0) + cents);
  };
  const names = ({ value, label }: (typeof people)[number]) =>
    ofChild && !isChildScope(accounts, value)
      ? ['dalla famiglia', 'alla famiglia']
      : value === SHARED
        ? ['dai conti in comune', 'ai conti in comune']
        : [`da ${label}`, `${/^a/i.test(label) ? 'ad' : 'a'} ${label}`];
  for (const person of people) {
    const item = list.find((entry) => entry.scope === person.value);
    if (!item) continue;
    const [from, to] = names(person);
    add(`Ricevuti ${from}`, item.received);
    add(`Dati ${to}`, item.given);
  }
  return [...sums].map(([label, cents]) => ({ label, cents }));
}
