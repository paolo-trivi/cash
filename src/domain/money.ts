/** Gli importi sono centesimi interi con segno: nessun arrotondamento in virgola mobile. */
export const MAX_CENTS = 100_000_000_00;

/** Legge «1.234,56», «12,5», «12.50» o «1234»; undefined se il testo non è un importo. */
export function parseEuro(text: string): number | undefined {
  const value = text.replace(/[\s€]/g, '');
  const match =
    /^([+-]?)(\d{1,3}(?:\.\d{3})+|\d+)(?:,(\d{1,2}))?$/.exec(value) ??
    /^([+-]?)(\d+)\.(\d{1,2})$/.exec(value);
  if (!match) return undefined;
  const whole = Number(match[2]!.replace(/\./g, ''));
  const cents = whole * 100 + Number((match[3] ?? '').padEnd(2, '0'));
  if (cents > MAX_CENTS) return undefined;
  return match[1] === '-' && cents ? -cents : cents;
}

/** Un numero letto da un foglio di calcolo, con al massimo due decimali. */
export function centsFromNumber(value: number): number | undefined {
  const cents = Math.round(value * 100);
  if (!Number.isFinite(value) || Math.abs(value * 100 - cents) > 1e-4)
    return undefined;
  return Math.abs(cents) <= MAX_CENTS ? cents : undefined;
}

const currency = new Intl.NumberFormat('it-IT', {
  style: 'currency',
  currency: 'EUR',
  useGrouping: 'always',
});
export const eur = (cents: number): string => currency.format(cents / 100);

/** «1234,56»: la forma usata nei campi di testo e nel CSV. */
export const plainEuro = (cents: number): string =>
  `${cents < 0 ? '-' : ''}${Math.floor(Math.abs(cents) / 100)},${String(
    Math.abs(cents) % 100,
  ).padStart(2, '0')}`;

/** «1.234,56»: la stessa cifra come si legge, per i campi di testo. */
export const fieldEuro = (cents: number): string =>
  plainEuro(cents).replace(/\B(?=(\d{3})+,)/g, '.');
