import { undecidedUses } from '@domain/children';
import type { Account, Recurring, Transaction } from '@domain/model';
import { scopeOf, type Scope } from '@domain/owners';
import { isWholeMonths, type Period, periodRange } from '@domain/periods';
import { dueTotals } from '@domain/schedule';
import type { BudgetProgress, Slice } from '@domain/summary';
import type { BankAlert } from './bank-alerts';
import { monthIt, monthShort, periodIt } from './format';

/** Ciò che la Panoramica mostra di ogni elenco: il resto è nella sua sezione. */
export const DUE_SHOWN = 3;
export const CATEGORIES_SHOWN = 5;
export const LATEST_SHOWN = 5;

const count = (value: number, one: string, many: string) =>
  `${value} ${value === 1 ? one : many}`;

export interface ToDoItems {
  banks: BankAlert[];
  /** Giroconti che Cash non ha unito da solo. */
  transfers: number;
  /** Scadenze riconosciute nei movimenti, da confermare. */
  proposals: number;
  /** Le domande: spese insolite e soldi dei figli. */
  questions: number;
}
export interface ToDo {
  count: number;
  title: string;
  /** Una riga per ogni guasto, chiamato per nome; il resto si riassume. */
  detail: string[];
  urgent: boolean;
}
/** La riga «Da fare». Senza nulla da fare `count` è zero e la riga non c'è. */
export function toDo({
  banks,
  transfers,
  proposals,
  questions,
}: ToDoItems): ToDo {
  const total = banks.length + transfers + proposals + questions;
  const urgent = banks.filter((item) => item.urgent);
  const others = urgent.length - 2;
  return {
    count: total,
    title: count(total, 'cosa da controllare', 'cose da controllare'),
    urgent: urgent.length > 0,
    detail: urgent.length
      ? [
          ...urgent.slice(0, 2).map((item) => item.short),
          ...(others > 0
            ? [`e ${count(others, 'altro avviso', 'altri avvisi')}`]
            : []),
        ]
      : [
          [
            ...banks.slice(0, 1).map((item) => item.short),
            ...(banks.length > 1
              ? [count(banks.length - 1, 'altro saldo', 'altri saldi')]
              : []),
            ...(transfers ? [count(transfers, 'giroconto', 'giroconti')] : []),
            ...(proposals
              ? [count(proposals, 'nuova scadenza', 'nuove scadenze')]
              : []),
            ...(questions ? [count(questions, 'domanda', 'domande')] : []),
          ].join(' · '),
        ],
  };
}

/** Le domande sui soldi dei figli che riguardano i conti che si guardano. */
export const childQuestions = (
  childMoves: Transaction[],
  accounts: Account[],
  scope: Scope,
): Transaction[] =>
  undecidedUses(childMoves, accounts).filter(
    (item) =>
      !scope ||
      accounts.some(
        (account) =>
          (account.id === item.accountId ||
            account.id === item.transferAccountId) &&
          (account.id === scope || scopeOf(account.ownerId) === scope),
      ),
  );

/** Come nelle notifiche: da qui un budget è quasi finito. */
const BUDGET_RATIO = 0.8;
/**
 * I budget da guardare: superati, o quasi finiti se il periodo è in corso. In
 * uno già chiuso «quasi finito» non è più un rischio: è andata bene.
 */
export const budgetsToWatch = (
  progress: BudgetProgress[],
  closed: boolean,
): BudgetProgress[] =>
  progress.filter(
    ({ spent, budget }) =>
      spent > budget || (!closed && spent >= budget * BUDGET_RATIO),
  );

/** Le categorie più grandi, e quanto fanno insieme le altre. */
export function topCategories(slices: Slice[], shown = CATEGORIES_SHOWN) {
  const rest = slices.slice(shown);
  return {
    top: slices.slice(0, shown),
    rest: {
      count: rest.length,
      amount: rest.reduce((sum, item) => sum + item.amount, 0),
    },
  };
}

/** «Risparmio» solo se c'è: un risparmio negativo non vuol dire nulla. */
export const netLabel = (net: number, isMonth: boolean): string =>
  net < 0
    ? 'Entrate meno uscite'
    : isMonth
      ? 'Risparmio del mese'
      : 'Risparmio';

/** A che cosa si riferisce il totale dell'anno, sotto quello del mese. */
export const yearLabel = (year: string, today: string): string =>
  year === today.slice(0, 4) ? 'Da inizio anno' : `In tutto il ${year}`;

/** Quante categorie per parte in «Cosa è cambiato». */
export const CHANGES_SHOWN = 5;
export interface Change {
  id: string;
  name: string;
  now: number;
  before: number;
  /** Positivo se si è speso di più. */
  diff: number;
}
/**
 * Le categorie in cui si è speso di più e di meno rispetto al periodo prima,
 * dalla differenza più grande. Insieme fanno la differenza delle uscite; chi
 * non è cambiato non c'è.
 */
export function spendingChanges(
  now: Slice[],
  before: Slice[],
): { more: Change[]; less: Change[] } {
  const byId = new Map<string, Change>();
  for (const [key, slices] of [
    ['now', now],
    ['before', before],
  ] as const)
    for (const { id, name, amount } of slices) {
      const change = byId.get(id) ?? { id, name, now: 0, before: 0, diff: 0 };
      change[key] = amount;
      change.diff = change.now - change.before;
      byId.set(id, change);
    }
  const changes = [...byId.values()].sort(
    (a, b) =>
      Math.abs(b.diff) - Math.abs(a.diff) || a.name.localeCompare(b.name, 'it'),
  );
  return {
    more: changes.filter((item) => item.diff > 0),
    less: changes.filter((item) => item.diff < 0),
  };
}

/**
 * «Ti restano»: il saldo di oggi meno le uscite attive che scadono entro la
 * fine del mese, comprese quelle in ritardo. Le entrate attese non si sommano.
 * Solo nel mese in corso, e solo se ci sono scadenze da pagare da seguire:
 * altrimenti ripeterebbe il saldo.
 */
export function monthLeft(
  available: number,
  recurring: Pick<Recurring, 'active' | 'amount' | 'nextDate'>[],
  period: Period,
  today: string,
): { toPay: number; left: number } | undefined {
  if (period !== today.slice(0, 7)) return undefined;
  const bills = recurring.filter((item) => item.active && item.amount < 0);
  if (!bills.length) return undefined;
  const { to } = periodRange(period);
  const { toPay } = dueTotals(bills.filter((item) => item.nextDate <= to));
  return { toPay, left: available - toPay };
}

/** Un giorno dopo «rispetto»: «all’8», «al 15». */
const atDay = (day: number): string =>
  day === 8 || day === 11 ? `all’${day}` : `al ${day}`;
/**
 * Il periodo del confronto, dopo «rispetto»: «a novembre», «al 1–2 dic»,
 * «al 2025». `long` scrive il mese intero, dove c'è posto.
 */
export function comparedTo(
  before: Period,
  /** Quello che si guarda: di un mese, l'anno vicino si capisce da solo. */
  period: Period,
  long = false,
): string {
  const isMonth = period.length === 7;
  if (before.length === 4) return `al ${before}`;
  const { from, to } = periodRange(before);
  if (isWholeMonths({ from, to })) {
    const name = isMonth
      ? monthIt(before).split(' ')[0]!.toLowerCase()
      : periodIt(before).toLowerCase();
    return `${name.startsWith('a') ? 'ad' : 'a'} ${name}`;
  }
  const first = Number(from.slice(8));
  const month = to.slice(0, 7);
  if (from.slice(0, 7) !== month)
    return `${atDay(first)} ${periodIt(before).replace(/^\d+ /, '')}`;
  const last = Number(to.slice(8));
  const days =
    first < last
      ? `${atDay(first)}–${last}`
      : first === 1
        ? 'al 1°'
        : atDay(first);
  return [
    days,
    long ? monthIt(month).split(' ')[0]!.toLowerCase() : monthShort(month),
    ...(isMonth ? [] : [month.slice(0, 4)]),
  ].join(' ');
}
