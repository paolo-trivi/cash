/** Abbina i movimenti letti dalla banca a quelli già presenti in Cash. */
export interface Matchable {
  date: string;
  /** Il giorno in cui la banca l'ha registrato, se è un altro. */
  bankDate?: string | null;
  amount: number;
  text: string;
}

const DAY = 86_400_000;
const days = (a: string, b: string) =>
  Math.abs(Date.parse(a) - Date.parse(b)) / DAY;
/**
 * La distanza fra due movimenti. Un estratto può avere solo la data contabile:
 * vale anche quella, ma dopo ogni coppia con la data d'acquisto vicina.
 */
function distanceOf(a: Matchable, b: Matchable, tolerance: number) {
  const distance = days(a.date, b.date);
  if (distance <= tolerance) return distance;
  const booked = days(a.bankDate ?? a.date, b.bankDate ?? b.date);
  return booked <= Math.min(1, tolerance) ? tolerance + 1 + booked : undefined;
}
/** I codici disposizione della banca, uguali nell'Excel e nell'open banking. */
const codes = (text: string) => new Set(text.match(/\d{12,}/g) ?? []);
const words = (text: string) =>
  new Set(text.toLowerCase().match(/[\p{L}\d]{4,}/gu) ?? []);
const shared = (a: Set<string>, b: Set<string>) => {
  let count = 0;
  for (const item of a) if (b.has(item)) count += 1;
  return count;
};

/**
 * Stesso importo e date vicine, perché la data di una spesa con carta può
 * differire da quella contabile. Ogni movimento si abbina una volta sola:
 * decidono prima il codice disposizione, poi la distanza e le parole comuni.
 * Restituisce l'indice in `existing` per ogni riga, oppure undefined.
 */
export function reconcile(
  rows: Matchable[],
  existing: Matchable[],
  tolerance = 5,
): (number | undefined)[] {
  const byAmount = new Map<number, number[]>();
  existing.forEach((item, index) => {
    const list = byAmount.get(item.amount);
    if (list) list.push(index);
    else byAmount.set(item.amount, [index]);
  });
  const pairs: {
    row: number;
    item: number;
    code: number;
    distance: number;
    common: number;
  }[] = [];
  rows.forEach((row, index) => {
    for (const item of byAmount.get(row.amount) ?? []) {
      const other = existing[item]!;
      const distance = distanceOf(row, other, tolerance);
      if (distance === undefined) continue;
      pairs.push({
        row: index,
        item,
        code: Math.min(1, shared(codes(row.text), codes(other.text))),
        distance,
        common: shared(words(row.text), words(other.text)),
      });
    }
  });
  pairs.sort(
    (a, b) => b.code - a.code || a.distance - b.distance || b.common - a.common,
  );
  const result: (number | undefined)[] = rows.map(() => undefined);
  const used = new Set<number>();
  for (const { row, item } of pairs) {
    if (result[row] !== undefined || used.has(item)) continue;
    result[row] = item;
    used.add(item);
  }
  return result;
}
