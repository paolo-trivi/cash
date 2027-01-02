import { shiftDays } from '@domain/dates';
import { daysBetween, periodMonths } from '@domain/periods';
import { monthIt } from './format';

/** Quanti spazi, al massimo, fra le righe orizzontali di un grafico. */
const INTERVALS = 5;

/**
 * Le righe orizzontali di un grafico, in centesimi: a numeri tondi e attorno a
 * tutti i valori. Mai più fitte di un euro, perché sull'asse non ci sono decimi.
 */
export function axisTicks(low: number, high: number): number[] {
  const rough = Math.max(100, (high - low) / INTERVALS);
  const base = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 5, 10].find((size) => size * base >= rough)! * base;
  const first = Math.floor(low / step);
  const last = Math.max(first + 1, Math.ceil(high / step));
  return Array.from(
    { length: last - first + 1 },
    // Senza `+ 0` lo zero potrebbe essere «-0».
    (_, index) => (first + index) * step + 0,
  );
}

/** Sotto questa durata contano i giorni, non i mesi. */
const SHORT_DAYS = 75;

/** Le date da scrivere sotto una linea: giorni, oppure inizi di mese o d'anno. */
export function dateTicks(from: string, to: string, most: number): string[] {
  const span = daysBetween(from, to);
  if (span < SHORT_DAYS) {
    const count = Math.min(span, most - 1);
    return Array.from({ length: count + 1 }, (_, index) =>
      shiftDays(from, count ? Math.round((span * index) / count) : 0),
    );
  }
  const starts = periodMonths(`${from}_${to}`)
    .map((month) => `${month}-01`)
    .filter((date) => date >= from);
  const order = (date: string) =>
    Number(date.slice(0, 4)) * 12 + Number(date.slice(5, 7)) - 1;
  const spaced = [1, 2, 3, 4, 6, 12, 24, 60, 120].map((every) =>
    starts.filter((date) => order(date) % every === 0),
  );
  return spaced.find((ticks) => ticks.length <= most) ?? spaced.at(-1)!;
}

/**
 * Sotto quali mesi scrivere l'anno, se cambia lungo il grafico: il primo e ogni
 * gennaio. Due anni vicini si coprirebbero: resta quello che comincia.
 */
export function yearMarks(months: string[]): Map<string, string> {
  const marks = new Map<string, string>();
  const year = (month: string) => month.slice(0, 4);
  if (!months.length || year(months[0]!) === year(months.at(-1)!)) return marks;
  months.forEach((month, index) => {
    if (
      month.endsWith('-01') ||
      (index === 0 && year(months[1]!) === year(month))
    )
      marks.set(month, year(month));
  });
  return marks;
}

/**
 * Il grafico a parole, per chi non lo vede: il valore più basso, il più alto e
 * l'ultimo. `euro` scrive l'importo.
 */
export function chartSummary(
  points: { when: string; value: number }[],
  euro: (cents: number) => string,
): string {
  const last = points.at(-1);
  if (!last) return 'Nessun valore.';
  const say = ({ when, value }: { when: string; value: number }) =>
    `${euro(value)} (${when})`;
  if (points.length === 1) return `${say(last)}.`;
  const low = points.reduce((a, b) => (b.value < a.value ? b : a));
  const high = points.reduce((a, b) => (b.value > a.value ? b : a));
  return low.value === high.value
    ? `Sempre ${euro(last.value)}, da ${points[0]!.when} a ${last.when}.`
    : `Minimo ${say(low)}, massimo ${say(high)}, ultimo valore ${say(last)}.`;
}

/** I mesi del riassunto: «gennaio 2027», in mezzo a una frase. */
export const monthInText = (month: string): string =>
  monthIt(month).toLocaleLowerCase('it');

/** Le colonne di una tabella per mese: a sinistra, in vista, il più recente. */
export const newestFirst = <T extends { month: string }>(months: T[]): T[] =>
  months.toSorted((a, b) => b.month.localeCompare(a.month));
