import type { Account, Automation, Member } from './model';

type Listed = Pick<Account, 'ownerId' | 'archived'>;
export interface AccountGroup<T> {
  /** `null`: tutta la famiglia. */
  ownerId: string | null;
  name: string;
  child: boolean;
  /** I conti in uso. */
  accounts: T[];
  /** Anche gli archiviati: il loro saldo conta ancora nei totali. */
  owned: T[];
}

/**
 * I conti per intestatario: prima i propri, poi quelli di tutti, infine i
 * figli. Gli archiviati stanno a parte, qualunque sia l'intestatario.
 */
export function groupAccounts<T extends Listed>(
  accounts: T[],
  members: Pick<Member, 'id' | 'name' | 'child'>[],
  me: string,
): { groups: AccountGroup<T>[]; archived: T[] } {
  const adults = members.filter((item) => !item.child);
  const children = members.filter((item) => item.child);
  const ids = new Set([
    me,
    null,
    ...[...adults, ...children].map((item) => item.id),
  ]);
  const groups = [...ids].map((ownerId) => {
    const owned = accounts.filter((item) => item.ownerId === ownerId);
    return {
      ownerId,
      name: ownerName(members, ownerId),
      child: children.some((item) => item.id === ownerId),
      accounts: owned.filter((item) => !item.archived),
      owned,
    };
  });
  return {
    groups: groups.filter((group) => group.accounts.length),
    archived: accounts.filter((item) => item.archived),
  };
}

export const ownerName = (
  members: Pick<Member, 'id' | 'name'>[],
  ownerId: string | null,
): string =>
  members.find((item) => item.id === ownerId)?.name ?? 'Tutta la famiglia';

/** Vero per i conti e le carte che nessuna banca collegata aggiorna. */
export const byHand = (
  account: Pick<Account, 'id' | 'kind'>,
  {
    bankAccounts,
    connections,
  }: Pick<Automation, 'bankAccounts'> & {
    connections: { id: string }[];
  },
): boolean =>
  (account.kind === 'bank' || account.kind === 'card') &&
  !bankAccounts.some(
    (row) =>
      row.accountId === account.id &&
      connections.some((item) => item.id === row.connectionId),
  );

/**
 * La riga sulle banche in cima a Conti. `connect` quando non c'è ancora nulla
 * da guardare: il tocco apre la procedura invece della sezione.
 */
export function bankStatus(
  connected: number,
  toCheck: number,
  /** Una registrazione lasciata a metà. */
  unfinished: boolean,
): { text: string; warning?: string; connect: boolean } {
  if (!connected)
    return {
      text: unfinished
        ? 'Collegamento della banca da finire'
        : 'Nessuna banca collegata',
      connect: true,
    };
  return {
    text:
      connected === 1 ? '1 banca collegata' : `${connected} banche collegate`,
    ...(toCheck ? { warning: `${toCheck} da controllare` } : {}),
    connect: false,
  };
}

/** Il saldo parte solo se è cambiato: quello vecchio lo ricalcola il server. */
export const changedBalance = (
  cents: number,
  current: number,
): { balance?: number } => (cents === current ? {} : { balance: cents });
