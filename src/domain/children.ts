import type { Account, ChildUse, Transaction } from './model';

type Move = Pick<Transaction, 'accountId' | 'amount' | 'date' | 'childUse'>;
type Owned = Pick<Account, 'id' | 'ownerId' | 'child'>;

export const CHILD_USE_LABELS: Record<ChildUse, string> = {
  own: 'Per il figlio',
  loan: 'In prestito',
  taken: 'Ripresi',
  repaid: 'Restituiti',
};

export interface ChildDebt<T> {
  /** Quanto resta da restituire. */
  left: number;
  /** Prestiti e restituzioni da quando c'è questo debito, dal più vecchio. */
  moves: T[];
}

/**
 * Quanto la famiglia deve a ogni figlio, per id. Chi restituisce più del dovuto
 * non va in credito: il resto è denaro del figlio, e un nuovo prestito riparte
 * da zero.
 */
export function childDebts<T extends Move>(
  moves: T[],
  accounts: Owned[],
): Map<string, ChildDebt<T>> {
  const owners = new Map(
    accounts.flatMap((item) =>
      item.child && item.ownerId ? [[item.id, item.ownerId] as const] : [],
    ),
  );
  const debts = new Map<string, ChildDebt<T>>();
  const sorted = [...moves].sort(
    (a, b) => a.date.localeCompare(b.date) || a.amount - b.amount,
  );
  for (const item of sorted) {
    const owner = owners.get(item.accountId);
    if (!owner) continue;
    const debt = debts.get(owner);
    if (item.childUse === 'loan' && item.amount < 0) {
      if (debt) {
        debt.left -= item.amount;
        debt.moves.push(item);
      } else debts.set(owner, { left: -item.amount, moves: [item] });
    } else if (item.childUse === 'repaid' && item.amount > 0 && debt) {
      debt.left -= item.amount;
      debt.moves.push(item);
      if (debt.left <= 0) debts.delete(owner);
    }
  }
  return debts;
}

/**
 * I passaggi con i figli ancora da spiegare: il denaro preso da loro e, finché
 * c'è un prestito aperto, quello che torna.
 */
export function undecidedUses<T extends Move>(
  moves: T[],
  accounts: Owned[],
): T[] {
  const debts = childDebts(moves, accounts);
  const owners = new Map(accounts.map((item) => [item.id, item.ownerId]));
  return moves.filter((item) => {
    if (item.childUse) return false;
    if (item.amount < 0) return true;
    const first = debts.get(owners.get(item.accountId) ?? '')?.moves[0];
    return first !== undefined && item.date >= first.date;
  });
}
