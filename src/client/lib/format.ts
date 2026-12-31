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
const month = part({ month: 'long', year: 'numeric' });
/** «Marzo 2026» da «2026-03» */
export const monthIt = (value: string): string => {
  const label = month(`${value}-01`);
  return label.charAt(0).toUpperCase() + label.slice(1);
};
const short = part({ month: 'short' });
export const monthShort = (value: string): string => short(`${value}-01`);

const compact = new Intl.NumberFormat('it-IT', {
  notation: 'compact',
  maximumFractionDigits: 1,
});
const whole = new Intl.NumberFormat('it-IT', { maximumFractionDigits: 0 });
/** Per gli assi dei grafici: intero fino a 10.000 €, poi abbreviato. */
export const axisEuro = (cents: number): string =>
  `${(Math.abs(cents) < 1_000_000 ? whole : compact).format(cents / 100)} €`;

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
