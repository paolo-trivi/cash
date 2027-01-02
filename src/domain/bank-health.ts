import type { Skipped } from './model';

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
