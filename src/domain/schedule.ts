import { shiftDays } from './dates';
import type { Recurring } from './model';
import { isLate } from './recurring';

type Listed = Pick<Recurring, 'active' | 'matchText' | 'nextDate'>;

/** Quanto c'è da pagare e quanto deve arrivare, separati e senza segno. */
export function dueTotals(items: Pick<Recurring, 'amount'>[]): {
  toPay: number;
  toReceive: number;
} {
  let toPay = 0;
  let toReceive = 0;
  for (const { amount } of items)
    if (amount < 0) toPay -= amount;
    else toReceive += amount;
  return { toPay, toReceive };
}

/** Da quanti giorni prima «Registra» è in evidenza. */
export const REGISTER_DAYS = 7;
/**
 * «Registra» serve quando la scadenza è in ritardo, o quando manca poco e Cash
 * non può riconoscerla da solo nei movimenti.
 */
export const registerNow = (item: Listed, today: string): boolean =>
  item.active &&
  (isLate(item, today) ||
    (!item.matchText && item.nextDate <= shiftDays(today, REGISTER_DAYS)));

export interface DueGroup<T> {
  /** «late», «paused» o il mese, «2027-01». */
  key: string;
  items: T[];
}
/** Prima quelle in ritardo, poi mese per mese, in fondo le sospese. */
export function dueGroups<T extends Listed>(
  items: T[],
  today: string,
): DueGroup<T>[] {
  const late: T[] = [];
  const paused: T[] = [];
  const months = new Map<string, T[]>();
  for (const item of [...items].sort((a, b) =>
    a.nextDate.localeCompare(b.nextDate),
  )) {
    if (!item.active) paused.push(item);
    else if (isLate(item, today)) late.push(item);
    else {
      const key = item.nextDate.slice(0, 7);
      months.set(key, [...(months.get(key) ?? []), item]);
    }
  }
  return [
    { key: 'late', items: late },
    ...[...months].map(([key, items]) => ({ key, items })),
    { key: 'paused', items: paused },
  ].filter((group) => group.items.length);
}

/**
 * Cosa dice `lastDate`, l'ultima volta che la scadenza cade. Se la prossima è
 * già oltre, o è finita o la data è da correggere.
 */
export const endLabel = (
  item: Pick<Recurring, 'active' | 'nextDate'> & { lastDate: string },
): string =>
  item.nextDate <= item.lastDate
    ? 'finisce il'
    : item.active
      ? 'doveva finire il'
      : 'finita il';
