import { readableDescription } from './bank-text';
import { nextOccurrence, shiftDays, type Frequency } from './dates';
import type { Recurring, Suggestion } from './model';

/** Quante volte l'anno cade ogni frequenza. */
const PER_YEAR: Record<Frequency, number> = {
  weekly: 52,
  monthly: 12,
  bimonthly: 6,
  quarterly: 4,
  semiannual: 2,
  yearly: 1,
};
export const yearlyAmount = (
  item: Pick<Recurring, 'amount' | 'frequency'>,
): number => item.amount * PER_YEAR[item.frequency];

/** Giorni di anticipo o ritardo entro cui un addebito è quello atteso. */
const WINDOW: Record<Frequency, number> = {
  weekly: 3,
  monthly: 10,
  bimonthly: 25,
  quarterly: 25,
  semiannual: 30,
  yearly: 30,
};
/** Oltre, un addebito atteso è in ritardo: fine settimana e festivi contano. */
const GRACE_DAYS = 5;
export const isLate = (
  item: Pick<Recurring, 'active' | 'matchText' | 'nextDate'>,
  today: string,
): boolean =>
  item.active &&
  item.nextDate < (item.matchText ? shiftDays(today, -GRACE_DAYS) : today);

const COMPANY =
  /(?<![\p{L}\d])(?:s\.? ?a\.? ?r\.? ?l|s\.? ?p\.? ?a|s\.? ?r\.? ?l|s\.? ?b|gmbh|ltd|inc)(?![\p{L}\d])/giu;

/**
 * Il nome dell'esercente con le sole lettere, senza forma societaria e codici:
 * «FIBRA DEMO S P A», «FibraDemo (PayPal)» e «Fibra Demo S.p.A.» sono uguali.
 */
export const merchantKey = (description: string): string =>
  readableDescription(description)
    .replace(/\s*\(PayPal\)$/i, '')
    // «Musica*AB12CD34»: il codice cambia a ogni addebito.
    .replace(/\*(?=\S*\d)\S+/g, ' ')
    .replace(COMPANY, ' ')
    .toLowerCase()
    .replace(/[^\p{L}]/gu, '');

/** Un nome di una o due lettere si troverebbe ovunque. */
const MIN_KEY = 3;
export const matchKeys = (matchText: string | null): string[] =>
  (matchText ?? '')
    .split(',')
    .map(merchantKey)
    .filter((key) => key.length >= MIN_KEY);
const matches = (key: string, keys: string[]) =>
  keys.some((item) => key.includes(item));

const similar = (a: number, b: number, ratio: number) =>
  a < 0 === b < 0 &&
  Math.min(Math.abs(a), Math.abs(b)) >=
    ratio * Math.max(Math.abs(a), Math.abs(b));

export interface Payment {
  id: string;
  date: string;
  description: string;
  amount: number;
  accountId: string;
  categoryId: string | null;
}
type Due = Pick<
  Recurring,
  | 'id'
  | 'amount'
  | 'frequency'
  | 'nextDate'
  | 'active'
  | 'matchText'
  | 'variable'
  | 'lastDate'
> & { anchorDay: number; linked: boolean };

export interface Settled {
  id: string;
  payments: string[];
  amount: number;
  /** Quella di partenza: se nel frattempo è cambiata, non si aggiorna. */
  dueDate: string;
  nextDate: string;
  anchorDay: number;
  active: boolean;
}

const distance = (a: string, b: string) =>
  Math.abs(Date.parse(a) - Date.parse(b)) / 86_400_000;

/**
 * Abbina le scadenze ai pagamenti ancora liberi: stesso esercente, data vicina
 * e importo almeno simile. La prima volta collega anche i pagamenti passati.
 */
export function settle(items: Due[], payments: Payment[]): Settled[] {
  const keyed = payments
    .map((item) => ({ ...item, key: merchantKey(item.description) }))
    .sort((a, b) => a.date.localeCompare(b.date));
  const used = new Set<string>();
  const result: Settled[] = [];
  for (const item of items) {
    const keys = matchKeys(item.matchText);
    if (!item.active || !keys.length) continue;
    const window = WINDOW[item.frequency];
    const own = keyed.filter((payment) => matches(payment.key, keys));
    const free = (amount: number, ratio = item.variable ? 0.5 : 0.75) =>
      own.filter(
        (payment) =>
          !used.has(payment.id) && similar(payment.amount, amount, ratio),
      );
    const taken: string[] = [];
    const take = (id: string) => {
      used.add(id);
      taken.push(id);
    };
    let { amount, nextDate, anchorDay } = item;
    let active: boolean = item.active;
    if (!item.linked)
      // Nel passato contano solo gli importi quasi uguali: gli altri possono
      // essere acquisti singoli.
      for (const payment of free(amount, item.variable ? 0.5 : 0.85))
        if (payment.date < shiftDays(nextDate, -window)) take(payment.id);
    while (active) {
      const candidates = free(amount).filter(
        (payment) => payment.date >= shiftDays(nextDate, -window),
      );
      if (!candidates.length) break;
      const [payment] = candidates
        .filter((entry) => entry.date <= shiftDays(nextDate, window))
        .sort(
          (a, b) =>
            Math.abs(a.amount - amount) - Math.abs(b.amount - amount) ||
            distance(a.date, nextDate) - distance(b.date, nextDate),
        );
      let from = nextDate;
      if (payment) {
        take(payment.id);
        if (!item.variable) amount = payment.amount;
        // Le bollette non hanno un giorno fisso: si riparte da quello vero.
        if (item.variable) {
          from = payment.date;
          anchorDay = Number(from.slice(8));
        }
      }
      // Senza pagamento, ma con uno successivo, questa scadenza è saltata.
      nextDate = nextOccurrence(from, item.frequency, anchorDay);
      if (item.lastDate && nextDate > item.lastDate) active = false;
    }
    if (taken.length || nextDate !== item.nextDate)
      result.push({
        id: item.id,
        payments: taken,
        amount,
        dueDate: item.nextDate,
        nextDate,
        anchorDay,
        active,
      });
  }
  return result;
}

/** Giorni fra due pagamenti, scarto ammesso e pagamenti che servono. */
const CADENCES: [Frequency, number, number, number][] = [
  ['weekly', 7, 2, 5],
  ['monthly', 30.4, 6, 3],
  ['bimonthly', 61, 17, 4],
  ['quarterly', 91, 12, 3],
  ['semiannual', 182.5, 15, 3],
  ['yearly', 365, 15, 2],
];
/** Con importi diversi serve qualche pagamento in più. */
const VARIABLE_MIN = 4;
const VARIABLE_CADENCES: Frequency[] = ['monthly', 'bimonthly', 'quarterly'];
/** Contano gli ultimi intervalli, non la storia lontana. */
const RECENT = 6;
/** Prelievi, commissioni e addebiti PayPal senza esercente non sono servizi. */
const IGNORED =
  /^(?:prelievo|comm(?:issioni?|prelievo)|costo(?:bonifico|trasferimento)|paypal(?:$|europe)|pagamento|trasferimento|bonifico)/;

/**
 * Le spese che si ripetono, una per esercente. `known` sono i nomi già coperti
 * da una scadenza.
 */
export function detect(
  payments: Payment[],
  known: string[],
  today: string,
): Suggestion[] {
  const groups = new Map<string, Payment[]>();
  for (const payment of [...payments].sort((a, b) =>
    a.date.localeCompare(b.date),
  )) {
    const key = merchantKey(payment.description);
    if (
      payment.amount >= 0 ||
      key.length < MIN_KEY ||
      IGNORED.test(key) ||
      matches(key, known)
    )
      continue;
    const list = groups.get(key);
    if (list) list.push(payment);
    else groups.set(key, [payment]);
  }

  const series = (list: Payment[], variable: boolean) => {
    // Un acquisto singolo dallo stesso esercente non nasconde l'abbonamento.
    for (const reference of variable ? list.slice(-1) : list.slice(-3)) {
      const group = list.filter((item) =>
        similar(item.amount, reference.amount, variable ? 0.5 : 0.85),
      );
      if (variable && group.length < list.length * 0.8) continue;
      const last = group.at(-1)!;
      const gaps = group
        .slice(1)
        .map((item, index) => distance(item.date, group[index]!.date))
        .slice(-RECENT);
      for (const [frequency, days, tolerance, minimum] of CADENCES) {
        if (variable && !VARIABLE_CADENCES.includes(frequency)) continue;
        if (
          group.length >=
            (variable ? Math.max(minimum, VARIABLE_MIN) : minimum) &&
          gaps.every((gap) => Math.abs(gap - days) <= tolerance) &&
          distance(last.date, today) <= days + tolerance &&
          // Due soli pagamenti possono essere un caso: devono somigliarsi molto.
          (group.length > 2 || similar(group[0]!.amount, last.amount, 0.95))
        )
          return { group, last, frequency };
      }
    }
    return undefined;
  };

  return [...groups].flatMap(([merchant, list]) => {
    const steady = series(list, false);
    const found = steady ?? series(list, true);
    if (!found) return [];
    const { group, last, frequency } = found;
    return [
      {
        merchant,
        description: readableDescription(last.description).replace(
          /\s*\(PayPal\)$/i,
          '',
        ),
        amount: steady
          ? last.amount
          : Math.round(
              group.reduce((sum, item) => sum + item.amount, 0) / group.length,
            ),
        accountId: last.accountId,
        categoryId: last.categoryId,
        frequency,
        nextDate: nextOccurrence(
          last.date,
          frequency,
          Number(last.date.slice(8)),
        ),
        variable: !steady,
        payments: group.length,
      },
    ];
  });
}
