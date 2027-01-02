export interface MonthPoint {
  day: number;
  days: number;
  /** Quanto del mese è passato, oggi compreso: da 0 a 100. */
  percent: number;
}

/**
 * A che punto è il mese scelto: una barra al 60% il giorno 10 pesa più che il
 * 28. Solo per il mese in corso: gli altri sono finiti o non cominciati.
 */
export function monthPoint(
  month: string,
  today: string,
): MonthPoint | undefined {
  if (today.slice(0, 7) !== month) return undefined;
  const [year, value, day] = today.split('-').map(Number) as [
    number,
    number,
    number,
  ];
  const days = new Date(Date.UTC(year, value, 0)).getUTCDate();
  return { day, days, percent: (day / days) * 100 };
}
