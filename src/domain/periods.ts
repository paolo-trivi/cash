import { type DateRange, isIsoDate, shiftDays, shiftMonth } from './dates';

/**
 * Un periodo è un testo, così sta anche in un indirizzo: «2026» è un anno,
 * «2026-03» un mese, «2026-03-10_2026-04-15» due date comprese.
 */
export type Period = string;

const monthEnd = (month: string) => shiftDays(`${shiftMonth(month, 1)}-01`, -1);

/** Le date del periodo, o undefined se il testo non è un periodo. */
export function parsePeriod(period: Period): DateRange | undefined {
  const [from = '', to = '', ...rest] = /^\d{4}$/.test(period)
    ? [`${period}-01-01`, `${period}-12-31`]
    : /^\d{4}-\d{2}$/.test(period) && isIsoDate(`${period}-01`)
      ? [`${period}-01`, monthEnd(period)]
      : period.split('_');
  return !rest.length && isIsoDate(from) && isIsoDate(to) && from <= to
    ? { from, to }
    : undefined;
}

export function periodRange(period: Period): DateRange {
  const range = parsePeriod(period);
  if (!range) throw new Error(`Periodo non valido: ${period}`);
  return range;
}

/** Il periodo fra due date: un mese o un anno intero restano tali. */
export function periodBetween({ from, to }: DateRange): Period {
  return (
    [from.slice(0, 7), from.slice(0, 4)].find((short) => {
      const range = periodRange(short);
      return range.from === from && range.to === to;
    }) ?? `${from}_${to}`
  );
}

const months = (value: string) =>
  Number(value.slice(0, 4)) * 12 + Number(value.slice(5, 7));

export const isWholeMonths = ({ from, to }: DateRange) =>
  from.endsWith('-01') && to === monthEnd(to.slice(0, 7));

/** Lo stesso periodo più avanti o indietro: mesi interi, altrimenti giorni. */
export function shiftPeriod(period: Period, steps: number): Period {
  const range = periodRange(period);
  if (isWholeMonths(range)) {
    const offset = steps * (months(range.to) - months(range.from) + 1);
    return periodBetween({
      from: `${shiftMonth(range.from.slice(0, 7), offset)}-01`,
      to: monthEnd(shiftMonth(range.to.slice(0, 7), offset)),
    });
  }
  const offset = steps * (daysBetween(range.from, range.to) + 1);
  return periodBetween({
    from: shiftDays(range.from, offset),
    to: shiftDays(range.to, offset),
  });
}

export const daysBetween = (from: string, to: string): number =>
  Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000);

/**
 * Con cosa si confronta: il periodo prima. Se è ancora in corso, solo i giorni
 * già passati: due giorni di gennaio non si misurano con tutto dicembre. Un
 * mese più corto si prende fino alla sua fine.
 */
export function previousPeriod(period: Period, today: string): Period {
  const range = periodRange(period);
  const before = shiftPeriod(period, -1);
  // Un mese è in corso anche nel suo ultimo giorno: il 28 febbraio si guarda
  // gennaio fino al 28.
  const isOver = period.length === 7 ? today > range.to : today >= range.to;
  if (today < range.from || isOver) return before;
  const { from, to } = periodRange(before);
  const same = shiftDays(from, daysBetween(range.from, today));
  return periodBetween({ from, to: same < to ? same : to });
}

/** I mesi toccati dal periodo, «YYYY-MM». */
export function periodMonths(period: Period): string[] {
  const { from, to } = periodRange(period);
  return Array.from({ length: months(to) - months(from) + 1 }, (_, index) =>
    shiftMonth(from.slice(0, 7), index),
  );
}

/** Il mese da mostrare dove se ne vede uno solo: l'ultimo già iniziato. */
export function periodMonth(period: Period, today: string): string {
  const { from, to } = periodRange(period);
  return (today >= from && today < to ? today : to).slice(0, 7);
}

/** Gli ultimi mesi, compreso quello in corso. */
export const lastMonths = (today: string, count: number): Period =>
  periodBetween({
    from: `${shiftMonth(today.slice(0, 7), 1 - count)}-01`,
    to: monthEnd(today.slice(0, 7)),
  });

/** Le scelte rapide, dalla più usata. */
export function quickPeriods(
  today: string,
): { label: string; value: Period }[] {
  const month = today.slice(0, 7);
  const year = Number(today.slice(0, 4));
  return [
    { label: 'Questo mese', value: month },
    { label: 'Mese scorso', value: shiftMonth(month, -1) },
    { label: 'Ultimi 3 mesi', value: lastMonths(today, 3) },
    { label: 'Ultimi 12 mesi', value: lastMonths(today, 12) },
    { label: 'Quest’anno', value: String(year) },
    { label: 'Anno scorso', value: String(year - 1) },
  ];
}
