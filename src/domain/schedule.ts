import type { Recurring } from './model';
import { isLate } from './recurring';

type Listed = Pick<Recurring, 'active' | 'matchText' | 'nextDate'>;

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
