import { isWholeMonths, type Period, periodRange } from '@domain/periods';
import { NEVER, REMINDER_DAYS } from '@domain/reminders';

const part = (options: Intl.DateTimeFormatOptions) => {
  const format = new Intl.DateTimeFormat('it-IT', {
    timeZone: 'UTC',
    ...options,
  });
  return (date: string) => format.format(new Date(`${date}T00:00:00Z`));
};
/** «10 mar 2026» */
export const dateIt = part({ day: 'numeric', month: 'short', year: 'numeric' });
/** «martedì 10 marzo» */
export const dayIt = part({ weekday: 'long', day: 'numeric', month: 'long' });
/** «10 mar» */
export const dayMonth = part({ day: 'numeric', month: 'short' });
/** «10 mar», con l'anno solo se non è quello di `today`. */
export const dateShort = (date: string, today: string): string =>
  date.slice(0, 4) === today.slice(0, 4) ? dayMonth(date) : dateIt(date);
const weekday = part({ weekday: 'short', day: 'numeric', month: 'short' });
/** «Oggi», «Domani», «ven 2 gen» */
export function dueIt(date: string, today: string): string {
  const days = Math.round((Date.parse(date) - Date.parse(today)) / 86_400_000);
  if (days === 0) return 'Oggi';
  if (days === 1) return 'Domani';
  return Math.abs(days) < 60 ? weekday(date) : dateIt(date);
}
const month = part({ month: 'long', year: 'numeric' });
/** «Marzo 2026» da «2026-03» */
export const monthIt = (value: string): string => {
  const label = month(`${value}-01`);
  return label.charAt(0).toUpperCase() + label.slice(1);
};
const short = part({ month: 'short' });
/** «G» per i grafici stretti. */
export const monthLetter = (value: string): string =>
  short(`${value}-01`).charAt(0).toUpperCase();
export const monthShort = (value: string): string => short(`${value}-01`);

const shortMonth = part({ month: 'short', year: 'numeric' });
/** «Marzo 2026», «2026», «gen – mar 2026», «10 mar – 15 apr 2026» */
export function periodIt(period: Period): string {
  if (period.length === 4) return period;
  if (period.length === 7) return monthIt(period);
  const { from, to } = periodRange(period);
  const whole = isWholeMonths({ from, to });
  const end = (whole ? shortMonth : dateIt)(to);
  if (from === to) return end;
  const sameYear = from.slice(0, 4) === to.slice(0, 4);
  const start = sameYear
    ? (whole ? short : dayMonth)(from)
    : (whole ? shortMonth : dateIt)(from);
  return `${start} – ${end}`;
}
/** «gen 26», per i grafici che passano da un anno all'altro. */
export const monthYear = (value: string): string =>
  `${monthShort(value)} ${value.slice(2, 4)}`;

const whole = new Intl.NumberFormat('it-IT', {
  maximumFractionDigits: 0,
  useGrouping: 'always',
});
const decimals = new Intl.NumberFormat('it-IT', {
  maximumFractionDigits: 3,
  useGrouping: 'always',
});
/**
 * Per gli assi dei grafici: «500 €», «8,2 mila €», «−82 mila €», «1,2 mln €».
 * «Mila» parte da due: «1 mila» non si dice. Gli spazi non vanno a capo.
 */
export const axisEuro = (cents: number): string => {
  const euros = Math.round(Math.abs(cents) / 100);
  const text =
    euros < 2000
      ? whole.format(euros)
      : euros < 1_000_000
        ? `${decimals.format(euros / 1000)} mila`
        : `${decimals.format(euros / 1_000_000)} mln`;
  return `${cents < 0 && euros ? '−' : ''}${text} €`.replaceAll(' ', '\u00a0');
};

/** «1 movimento», «3 movimenti» */
export const movements = (count: number): string =>
  count === 1 ? '1 movimento' : `${count} movimenti`;

export const FREQUENCY_LABELS = {
  weekly: 'Ogni settimana',
  monthly: 'Ogni mese',
  bimonthly: 'Ogni 2 mesi',
  quarterly: 'Ogni 3 mesi',
  semiannual: 'Ogni 6 mesi',
  yearly: 'Ogni anno',
} as const;

export const ACCOUNT_KIND_LABELS = {
  bank: 'Conto corrente',
  card: 'Carta',
  cash: 'Contanti',
  savings: 'Risparmio',
  investment: 'Investimenti',
  loan: 'Mutuo o prestito',
} as const;

/** «7 giorni prima» */
export const leadIt = (days: number): string =>
  days === 0
    ? 'Il giorno stesso'
    : days === 1
      ? '1 giorno prima'
      : `${days} giorni prima`;
/** Le scelte per una scadenza. Vuoto: come le altre, o nessuno se non è attiva. */
export const reminderOptions = (active: boolean) => [
  { value: '', label: active ? 'Come le altre' : 'Nessuno' },
  ...(active ? [{ value: String(NEVER), label: 'Mai' }] : []),
  ...REMINDER_DAYS.map((days) => ({
    value: String(days),
    label: leadIt(days),
  })),
];
export const reminderValue = (remindDays: number | null, active: boolean) =>
  remindDays === null || (remindDays === NEVER && !active)
    ? ''
    : String(remindDays);
export const remindDaysOf = (value: string) =>
  value === '' ? null : Number(value);

/** La quota di un totale, «12%». Vuota se uno dei due non è positivo. */
export const percent = (part: number, total: number): string =>
  part > 0 && total > 0 ? `${Math.round((part / total) * 100)}%` : '';
