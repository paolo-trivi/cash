export interface DateRange {
  from: string;
  to: string;
}

export const FREQUENCIES = [
  'weekly',
  'monthly',
  'bimonthly',
  'quarterly',
  'semiannual',
  'yearly',
] as const;
export type Frequency = (typeof FREQUENCIES)[number];

const MONTHS: Record<Exclude<Frequency, 'weekly'>, number> = {
  monthly: 1,
  bimonthly: 2,
  quarterly: 3,
  semiannual: 6,
  yearly: 12,
};

const ROME_DATE = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Rome' });
const ROME_HOUR = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Europe/Rome',
  hour: '2-digit',
  hourCycle: 'h23',
});
/**
 * Il giorno e l'ora in Italia, ovunque si trovi chi guarda. Li usano il server
 * e le notifiche: chi è all'estero vede gli stessi giorni che Cash applica.
 */
export const romeDate = (now = new Date()): string => ROME_DATE.format(now);
export const romeHour = (now = new Date()): number =>
  Number(ROME_HOUR.format(now));

/** Il giorno di calendario locale, non quello UTC. */
export const localDate = (date = new Date()): string =>
  [date.getFullYear(), date.getMonth() + 1, date.getDate()]
    .map((part, index) => String(part).padStart(index ? 2 : 4, '0'))
    .join('-');

/** Una data reale come YYYY-MM-DD, altrimenti undefined. */
export function isoDate(
  year: number,
  month: number,
  day: number,
): string | undefined {
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
    ? date.toISOString().slice(0, 10)
    : undefined;
}

export function isIsoDate(value: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  return (
    match !== null &&
    isoDate(Number(match[1]), Number(match[2]), Number(match[3])) === value
  );
}

/** L'età in un giorno: «8 mesi» fino ai due anni, poi «12 anni». */
export function ageText(birthDate: string, today: string): string {
  const [year, month, day] = birthDate.split('-').map(Number) as number[];
  const [nowYear, nowMonth, nowDay] = today.split('-').map(Number) as number[];
  const months = Math.max(
    0,
    (nowYear! - year!) * 12 + (nowMonth! - month!) - (nowDay! < day! ? 1 : 0),
  );
  if (months >= 24) return `${Math.floor(months / 12)} anni`;
  return months === 1 ? '1 mese' : `${months} mesi`;
}

/** «31/12/2026» come YYYY-MM-DD. */
export function italianDate(text: string): string | undefined {
  const match = /^(\d{2})[/.](\d{2})[/.](\d{4})$/.exec(text.trim());
  return match
    ? isoDate(Number(match[3]), Number(match[2]), Number(match[1]))
    : undefined;
}

export const shiftDays = (date: string, days: number): string =>
  new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000)
    .toISOString()
    .slice(0, 10);

export function shiftMonth(month: string, offset: number): string {
  const [year, value] = month.split('-').map(Number) as [number, number];
  return new Date(Date.UTC(year, value - 1 + offset, 1))
    .toISOString()
    .slice(0, 7);
}

/**
 * La scadenza successiva. `anchorDay` è il giorno scelto all'inizio: una
 * scadenza del 31 cade il 28 febbraio e torna al 31 marzo.
 */
export function nextOccurrence(
  date: string,
  frequency: Frequency,
  anchorDay: number,
): string {
  if (frequency === 'weekly') return shiftDays(date, 7);
  const month = shiftMonth(date.slice(0, 7), MONTHS[frequency]);
  const [year, value] = month.split('-').map(Number) as [number, number];
  const lastDay = new Date(Date.UTC(year, value, 0)).getUTCDate();
  return `${month}-${String(Math.min(anchorDay, lastDay)).padStart(2, '0')}`;
}

/** Unisce i periodi sovrapposti o adiacenti. */
export function mergeRanges(ranges: DateRange[]): DateRange[] {
  const merged: DateRange[] = [];
  for (const range of [...ranges].sort((a, b) =>
    a.from.localeCompare(b.from),
  )) {
    const last = merged.at(-1);
    if (last && range.from <= shiftDays(last.to, 1)) {
      if (range.to > last.to) last.to = range.to;
    } else merged.push({ from: range.from, to: range.to });
  }
  return merged;
}

/** I giorni non coperti fra il primo e l'ultimo periodo importato. */
export const rangeGaps = (merged: DateRange[]): DateRange[] =>
  merged.slice(1).map((range, index) => ({
    from: shiftDays(merged[index]!.to, 1),
    to: shiftDays(range.from, -1),
  }));
