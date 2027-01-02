import type { Skipped } from './model';

/**
 * La banca dà solo gli ultimi giorni, e oltre i 90 molte chiedono una nuova
 * conferma: i movimenti più vecchi vanno importati da un estratto conto.
 */
export const HISTORY_DAYS = 89;
/** Un avviso al terzo giorno di fermo, poi a due settimane e a due mesi. */
export const STALE_DAYS = [60, 14, 3];
/** Parte ogni 24 ore: oltre un giorno e mezzo ne ha saltato almeno uno. */
const DAILY_HOURS = 36;

/** Le date di D1 sono UTC, scritte senza fuso. */
const utc = (value: string) =>
  Date.parse(value.includes('T') ? value : `${value.replace(' ', 'T')}Z`);
const days = (from: string, to: string) =>
  Math.round(
    (Date.parse(to.slice(0, 10)) - Date.parse(from.slice(0, 10))) / 86_400_000,
  );

/** Da quanti giorni un aggiornamento non riesce. */
export const staleDays = (last: string, today: string): number =>
  Math.max(0, days(last, today));

/** Vero se il lavoro del mattino ha saltato almeno un giro. Mai partito: no. */
export const dailyLate = (dailyAt: string | null, now: Date): boolean =>
  dailyAt !== null && now.getTime() - utc(dailyAt) > DAILY_HOURS * 3_600_000;

/** I giorni che la banca non restituirà più alla prossima lettura. */
export const lostDays = (syncedTo: string | null, today: string): number =>
  syncedTo ? Math.max(0, days(syncedTo, today) - HISTORY_DAYS) : 0;

const count = (value: number, one: string, many: string) =>
  `${value} ${value === 1 ? one : many}`;

/**
 * «3 movimenti non importati: 2 non in euro, 1 che Cash non sa leggere.»
 * Vuoto se l'ultima lettura ha importato tutto.
 */
export function skippedText(skipped: Skipped): string {
  const foreign = skipped.currency ?? 0;
  const unreadable = (skipped.shape ?? 0) + (skipped.sign ?? 0);
  const total = foreign + unreadable;
  if (!total) return '';
  const parts = [
    ...(foreign ? [`${foreign} non in euro`] : []),
    ...(unreadable ? [`${unreadable} che Cash non sa leggere`] : []),
  ];
  return `${count(total, 'movimento non importato', 'movimenti non importati')}: ${parts.join(', ')}.`;
}
