import { type DateRange, shiftMonth } from '@domain/dates';
import type { Transaction } from '@domain/model';
import {
  parsePeriod,
  type Period,
  periodMonths,
  periodRange,
  quickPeriods,
} from '@domain/periods';
import { EMPTY_FILTER, type TransactionFilter } from '@domain/summary';
import { dayIt, monthIt, periodIt } from './format';

/** Ciò che si è scelto in Movimenti. */
export interface MovementFilter extends Omit<TransactionFilter, 'period'> {
  /**
   * Vuoto per tutti i periodi; `null` finché non se ne sceglie uno. Così, se
   * l'app resta aperta fino al mese dopo, l'elenco arriva sempre a oggi.
   */
  period: Period | null;
  /**
   * Chi cerca un nome di solito non ricorda quando è stato: la ricerca guarda
   * tutti i periodi, finché non se ne sceglie uno mentre si cerca.
   */
  narrowed: boolean;
}

export const START_FILTER: MovementFilter = {
  ...EMPTY_FILTER,
  period: null,
  narrowed: false,
};

/**
 * Da dove si parte. L'anno in corso, a gennaio, nasconderebbe quasi tutto:
 * dodici mesi ci sono sempre. Scritto con le date anche a dicembre, quando
 * coincide con l'anno, per non confonderlo con l'anno scelto apposta.
 */
export const startPeriod = (today: string): Period => {
  const month = today.slice(0, 7);
  return `${shiftMonth(month, -11)}-01_${periodRange(month).to}`;
};

const chosenOrStart = (period: Period, today: string) =>
  period === startPeriod(today) ? null : period;

/** I filtri scritti nell'indirizzo: le altre sezioni aprono Movimenti così. */
export function filterFromUrl(search: string, today: string): MovementFilter {
  const query = new URLSearchParams(search);
  const period = query.get('periodo') ?? query.get('mese') ?? '';
  const direction = query.get('tipo');
  return {
    ...START_FILTER,
    period: parsePeriod(period) ? chosenOrStart(period, today) : null,
    categoryId: query.get('categoria') ?? '',
    accountId: query.get('conto') ?? '',
    memberId: query.get('persona') ?? '',
    direction:
      direction === 'eccezionali'
        ? 'exceptional'
        : direction === 'da-confermare'
          ? 'hint'
          : '',
  };
}

const isSearching = ({ query }: MovementFilter) => Boolean(query.trim());

/** Il periodo che si sta guardando davvero. */
export const activePeriod = (filter: MovementFilter, today: string): Period =>
  isSearching(filter) && !filter.narrowed
    ? ''
    : (filter.period ?? startPeriod(today));

/** Scrivere apre a tutti i periodi; cancellando si torna a quello di prima. */
export const withQuery = (
  filter: MovementFilter,
  query: string,
): MovementFilter => ({
  ...filter,
  query,
  narrowed: Boolean(query.trim()) && filter.narrowed,
});

/** Un periodo scelto mentre si cerca vale anche per la ricerca. */
export const withPeriod = (
  filter: MovementFilter,
  period: Period,
  today: string,
): MovementFilter => ({
  ...filter,
  period: chosenOrStart(period, today),
  narrowed: isSearching(filter) && period !== '',
});

/** Senza un periodo scelto: la ricerca guarda ovunque, l'elenco riparte. */
export const withoutPeriod = (filter: MovementFilter): MovementFilter => ({
  ...filter,
  period: null,
  narrowed: false,
});

/** Vero se il periodo l'ha scelto una persona, e quindi si può togliere. */
export const isPeriodChosen = (filter: MovementFilter): boolean =>
  isSearching(filter) ? filter.narrowed : filter.period !== null;

/** «Ultimi 12 mesi», «Anno 2026», «Dicembre 2026», «Tutti i periodi» */
export function periodLabel(period: Period, today: string): string {
  if (!period) return 'Tutti i periodi';
  if (period === startPeriod(today)) return 'Ultimi 12 mesi';
  if (period.length === 4) return `Anno ${period}`;
  const quick = quickPeriods(today).find((item) => item.value === period);
  return quick?.label.startsWith('Ultimi') ? quick.label : periodIt(period);
}

/** Un mese si sceglie dentro il suo anno. */
const baseOf = (period: Period): Period =>
  period.length === 7 ? period.slice(0, 4) : period;

interface Choices {
  value: string;
  options: { value: string; label: string }[];
}

/** La prima scelta: dodici mesi, tutto, un anno, o il periodo già arrivato. */
export function periodChoices(
  period: Period,
  years: number[],
  today: string,
): Choices {
  const value = baseOf(period);
  const known = new Set([...years.map(String), today.slice(0, 4)]);
  if (value.length === 4) known.add(value);
  const values = [
    startPeriod(today),
    '',
    ...[...known].sort((a, b) => b.localeCompare(a)),
  ];
  if (!values.includes(value)) values.unshift(value);
  return {
    value,
    options: values.map((item) => ({
      value: item,
      label: periodLabel(item, today),
    })),
  };
}

/** La seconda: un mese del periodo scelto, o tutti. */
export function monthChoices(period: Period, today: string): Choices {
  const base = baseOf(period);
  const months = periodMonths(base || startPeriod(today));
  const inYear = base.length === 4;
  return {
    value: period,
    options: [
      { value: base, label: 'Tutti i mesi' },
      // Fra due anni, prima i mesi più vicini.
      ...(inYear ? months : months.reverse()).map((value) => ({
        value,
        // L'anno è già scritto accanto.
        label: inYear ? monthIt(value).split(' ')[0]! : monthIt(value),
      })),
    ],
  };
}

/** Passando a un altro anno resta scelto lo stesso mese. */
export const changeBase = (period: Period, base: Period): Period =>
  period.length === 7 && base.length === 4 ? base + period.slice(4) : base;

/** I giorni da leggere. Per tutti i periodi, dal primo all'ultimo anno. */
export function rangeToRead(
  period: Period,
  years: number[],
): DateRange | undefined {
  if (period) return periodRange(period);
  return years.length
    ? { from: `${Math.min(...years)}-01-01`, to: `${Math.max(...years)}-12-31` }
    : undefined;
}

export const covers = (read: DateRange, wanted: DateRange): boolean =>
  read.from <= wanted.from && read.to >= wanted.to;

/**
 * Dove chiedere se due movimenti sono un giroconto: sul primo dei due che si
 * incontra nell'elenco, o sull'unico rimasto se i filtri nascondono l'altro.
 */
export function hintRows(
  items: Pick<Transaction, 'id' | 'hintId'>[],
): Set<string> {
  const asked = new Set<string>();
  for (const { id, hintId } of items)
    if (hintId && !asked.has(hintId)) asked.add(id);
  return asked;
}

/** «venerdì 1 gennaio», con l'anno solo se non è quello in corso. */
export const dayTitle = (date: string, today: string): string =>
  date.slice(0, 4) === today.slice(0, 4)
    ? dayIt(date)
    : `${dayIt(date)} ${date.slice(0, 4)}`;
