import type { TaxRate, TaxReturn } from './model';

/** Un rigo del Quadro E con una spesa che si recupera in più anni. */
export interface TaxRow {
  /** Il rigo, come è stampato: «E41», «E61»… */
  line: string;
  year?: number;
  /** Il codice della spesa: tipologia, tipo di intervento o codice. */
  kind?: number;
  /** Il codice della percentuale, se la casella è compilata. */
  rateCode?: number;
  installment?: number;
  /** Casella «Opzione 2023»: il Superbonus del 2023 in dieci anni. */
  option?: boolean;
  /** La spesa, in euro interi. */
  spent?: number;
}

/** Ciò che si legge in un 730, per una persona. */
export interface TaxSheet {
  /** L'anno dei redditi, quello prima del rimborso. */
  taxYear: number | null;
  /** Il codice fiscale resta sul dispositivo: serve solo a proporre la persona. */
  taxCode: string | null;
  rows: TaxRow[];
  /** Le detrazioni calcolate nel 730-3, per rigo, in euro. */
  summary: Partial<Record<number, number>>;
  /** Il rimborso, in euro. */
  refund: number | null;
}

/** I righi del 730-3 che dicono quanto vale ogni gruppo di rate. */
const GROUPS = {
  E41: 29,
  E57: 30,
  E61: 31,
  E59: 33,
  E56: 40,
} as const;
export const SUMMARY_LINES = [29, 30, 31, 33, 40] as const;
/** L'imposta che resta: a zero, una parte delle detrazioni va persa. */
export const NET_TAX = 50;
/** Le spese sanitarie di quest'anno divise in quattro. */
export const NEW_HEALTH = 136;

const groupOf = (line: string): number | undefined =>
  /^E4[1-3]$/.test(line)
    ? GROUPS.E41
    : /^E6[12]$/.test(line)
      ? GROUPS.E61
      : GROUPS[line as keyof typeof GROUPS];

const between = (value: number, from: number, to: number) =>
  value >= from && value <= to;

/** La percentuale scritta nella casella, uguale per tutti gli interventi. */
const boxRate = (code: number | undefined, year: number) =>
  code === 1
    ? 110
    : code === 2
      ? year === 2024
        ? 70
        : year >= 2025
          ? 65
          : 90
      : code === 3
        ? 50
        : undefined;

interface Rule {
  percent: number;
  installments: number;
  /** Il Superbonus del 2022 si può dividere in quattro o in dieci. */
  superbonus?: boolean;
  label: string;
}

/** Sezione III A: ristrutturazioni, sismabonus, facciate, barriere. */
function building({ kind = 0, rateCode, option }: TaxRow, year: number): Rule {
  const box = boxRate(rateCode, year);
  const reduced = year >= 2025 ? 36 : 50;
  const superbonus =
    rateCode === 1 ||
    rateCode === 2 ||
    (between(kind, 16, 18) && year <= 2022 && box === undefined);
  const percent =
    box ??
    (kind === 4
      ? 65
      : between(kind, 5, 11)
        ? year >= 2025
          ? 36
          : [50, 70, 80, 75, 85, 75, 85][kind - 5]!
        : kind === 12 || kind === 13
          ? 36
          : kind === 15
            ? year >= 2022
              ? 60
              : 90
            : between(kind, 16, 18)
              ? year <= 2022
                ? 110
                : 50
              : kind === 21 || kind === 22
                ? 75
                : reduced);
  const quick =
    year <= 2023 &&
    ((between(kind, 5, 11) && rateCode === undefined) ||
      ((kind === 21 || kind === 22) && year >= 2022) ||
      (kind === 19 && year === 2021));
  return {
    percent,
    installments: superbonus
      ? superInstallments(year, option)
      : quick
        ? 5
        : kind === 19 && year === 2022
          ? 5
          : 10,
    superbonus: superbonus || (kind === 19 && year === 2022),
    label: superbonus
      ? 'Superbonus'
      : between(kind, 5, 11)
        ? 'Sismabonus'
        : kind === 12 || kind === 13
          ? 'Bonus verde'
          : kind === 15
            ? 'Bonus facciate'
            : kind === 21 || kind === 22
              ? 'Barriere architettoniche'
              : 'Ristrutturazione',
  };
}

const ENERGY: Record<number, string> = {
  1: 'Riqualificazione energetica',
  2: 'Isolamento e infissi',
  3: 'Pannelli solari',
  4: 'Climatizzazione invernale',
  5: 'Schermature solari',
  6: 'Caldaia a biomasse',
  12: 'Infissi',
  13: 'Caldaia a condensazione',
  14: 'Micro-cogeneratori',
  15: 'Bonus facciate',
};

/** Sezione IV: risparmio energetico. */
function energy({ kind = 0, rateCode, option }: TaxRow, year: number): Rule {
  const box = boxRate(rateCode, year);
  const superbonus =
    rateCode === 1 ||
    rateCode === 2 ||
    (between(kind, 30, 33) && year <= 2022 && box === undefined);
  const percent =
    box ??
    (superbonus
      ? 110
      : year >= 2025
        ? 36
        : kind === 15
          ? year >= 2022
            ? 60
            : 90
          : [5, 6, 12, 13].includes(kind)
            ? year <= 2017
              ? 65
              : 50
            : ({ 8: 70, 9: 75, 10: 80, 11: 85 }[kind] ?? 65));
  return {
    percent,
    installments: superbonus ? superInstallments(year, option) : 10,
    superbonus,
    label: superbonus
      ? 'Superbonus, risparmio energetico'
      : (ENERGY[kind] ?? 'Risparmio energetico'),
  };
}

const superInstallments = (year: number, option?: boolean) =>
  year <= 2021 ? 5 : year <= 2023 && !option ? 4 : 10;

/** Rigo E56: contributi da riscattare e colonnine per l'auto. */
function other({ kind, rateCode, option }: TaxRow, year: number): Rule {
  if (kind === 1)
    return { percent: 50, installments: 5, label: 'Riscatto dei contributi' };
  if (kind === 2)
    return { percent: 50, installments: 10, label: 'Colonnina di ricarica' };
  return {
    percent: { 2: 90, 3: 70, 4: 65 }[rateCode ?? 1] ?? 110,
    installments: superInstallments(year, option),
    superbonus: true,
    label: 'Colonnina di ricarica, Superbonus',
  };
}

const RULES: Record<string, (row: TaxRow, year: number) => Rule> = {
  E4: () => ({ percent: 19, installments: 4, label: 'Veicolo per disabili' }),
  E5: () => ({ percent: 19, installments: 4, label: 'Cane guida' }),
  E6: () => ({ percent: 19, installments: 4, label: 'Spese sanitarie' }),
  E57: () => ({ percent: 50, installments: 10, label: 'Bonus mobili' }),
  E59: () => ({
    percent: 50,
    installments: 10,
    label: 'IVA sulla casa in classe A o B',
  }),
  E56: other,
};
const ruleFor = (line: string) =>
  /^E4[1-3]$/.test(line)
    ? building
    : /^E6[12]$/.test(line)
      ? energy
      : RULES[line];

/**
 * Quanto vale una rata, in centesimi: come nel 730, la spesa divisa si
 * arrotonda all'euro e poi si applica la percentuale.
 */
export const yearlyRefund = ({
  spent,
  percent,
  installments,
}: Pick<TaxRate, 'spent' | 'percent' | 'installments'>): number =>
  Math.round(spent / 100 / installments) * percent;

export interface TaxReading {
  rates: TaxRate[];
  /** Cosa controllare prima di salvare. */
  doubts: string[];
  /** Le somme tornano tutte con quelle del 730-3. */
  verified: boolean;
}

/** Oltre questa differenza in euro non è più un arrotondamento. */
const TOLERANCE = 2;

/** L'anno dei redditi ricavato dai righi, quando sul foglio non si legge. */
export function guessTaxYear(rows: TaxRow[]): number | null {
  const votes = new Map<number, number>();
  for (const { line, year, installment } of rows)
    if (year && installment && /^E(4[1-3]|6[12])$/.test(line)) {
      const guess = year + installment - 1;
      votes.set(guess, (votes.get(guess) ?? 0) + 1);
    }
  const [best, second] = [...votes].sort(([, a], [, b]) => b - a);
  return best && best[1] !== second?.[1] ? best[0] : null;
}

/** Trasforma i righi letti in rate, e dice dove non tornano. */
export function readRates(sheet: TaxSheet, taxYear: number): TaxReading {
  const rates: TaxRate[] = [];
  const doubts: string[] = [];
  const sums = new Map<number, number>();
  for (const row of sheet.rows) {
    const { line, spent } = row;
    const rule = ruleFor(line);
    if (!rule) continue;
    if (!spent) {
      doubts.push(`Rigo ${line}: non leggo la spesa, aggiungila a mano.`);
      continue;
    }
    const read = row.installment;
    const year = row.year ?? (read ? taxYear - read + 1 : undefined);
    if (!year || year > taxYear || year < taxYear - 10) {
      doubts.push(
        row.year
          ? `Rigo ${line}: l’anno ${row.year} non torna, aggiungilo a mano.`
          : `Rigo ${line}: non leggo l’anno, aggiungilo a mano.`,
      );
      continue;
    }
    const { percent, installments, superbonus, label } = rule(row, year);
    const expected = taxYear - year + 1;
    // Il Superbonus del 2022 diviso in dieci comincia un anno dopo.
    const late = superbonus && year === 2022 && read === expected - 1;
    const installment = late ? read : expected;
    const total = late ? 10 : installments;
    if (read && read !== installment)
      doubts.push(
        `Rigo ${line}: leggo la rata ${read}, ma per una spesa del ${year} dovrebbe essere la ${installment}.`,
      );
    if (installment > total) {
      doubts.push(
        `Rigo ${line}: le rate della spesa del ${year} risultano finite.`,
      );
      continue;
    }
    const rate = {
      description: label,
      year,
      spent: spent * 100,
      percent,
      installment,
      installments: total,
    };
    rates.push(rate);
    const group = groupOf(line);
    if (group)
      sums.set(group, (sums.get(group) ?? 0) + yearlyRefund(rate) / 100);
  }
  const health = sheet.summary[NEW_HEALTH];
  if (health)
    rates.push({
      description: 'Spese sanitarie',
      year: taxYear,
      spent: health * 100,
      percent: 19,
      installment: 1,
      installments: 4,
    });
  let checked = 0;
  for (const group of SUMMARY_LINES) {
    const printed = sheet.summary[group];
    const sum = sums.get(group) ?? 0;
    if (printed === undefined) continue;
    if (Math.abs(printed - sum) <= TOLERANCE) checked += sum ? 1 : 0;
    else
      doubts.push(
        `Nel 730-3 il rigo ${group} dice ${printed} €, le rate qui sotto fanno ${Math.round(sum)} €.`,
      );
  }
  const verified = !doubts.length && checked > 0 && checked === sums.size;
  if (rates.length && sheet.summary[NET_TAX] === 0)
    doubts.push(
      'L’imposta netta è zero: una parte delle detrazioni potrebbe non essere stata rimborsata.',
    );
  return { rates, doubts, verified };
}

const letters = (text: string, set: RegExp) =>
  (text.match(set) ?? []).join('').toUpperCase();
/** Le tre lettere del nome in un codice fiscale. */
function nameCode(name: string): string {
  const plain = name.normalize('NFD').replace(/[^a-z]/gi, '');
  const consonants = letters(plain, /[^aeiou]/gi);
  return consonants.length > 3
    ? consonants[0]! + consonants[2]! + consonants[3]!
    : `${consonants}${letters(plain, /[aeiou]/gi)}XXX`.slice(0, 3);
}
/** Di chi è il 730, se il nome di una sola persona corrisponde. */
export function memberFor<T extends { name: string }>(
  taxCode: string | null,
  members: T[],
): T | undefined {
  if (!taxCode) return undefined;
  const found = members.filter(({ name }) =>
    name.split(/\s+/).some((word) => nameCode(word) === taxCode.slice(3, 6)),
  );
  return found.length === 1 ? found[0] : undefined;
}

export interface RefundSource extends TaxRate {
  memberId: string;
  /** Quanto vale ogni anno, in centesimi. */
  amount: number;
  /** L'ultimo anno in cui arriva. */
  until: number;
}
export interface RefundYear {
  year: number;
  total: number;
  sources: RefundSource[];
}

/** L'ultimo 730 di ogni persona: contiene già le rate dei precedenti. */
export const latestReturns = (returns: TaxReturn[]): TaxReturn[] =>
  returns.filter(
    (item) =>
      !returns.some(
        (other) => other.memberId === item.memberId && other.year > item.year,
      ),
  );

/** Anno per anno, le rate ancora da ricevere. */
export function refundForecast(
  returns: TaxReturn[],
  thisYear: number,
): RefundYear[] {
  const years = new Map<number, RefundSource[]>();
  for (const { memberId, year, rates } of latestReturns(returns))
    for (const rate of rates) {
      const until = year + rate.installments - rate.installment;
      for (let next = Math.max(year + 1, thisYear); next <= until; next++)
        years.set(next, [
          ...(years.get(next) ?? []),
          {
            ...rate,
            memberId,
            installment: rate.installment + next - year,
            amount: yearlyRefund(rate),
            until,
          },
        ]);
    }
  return [...years]
    .sort(([a], [b]) => a - b)
    .map(([year, sources]) => ({
      year,
      total: sources.reduce((sum, item) => sum + item.amount, 0),
      sources: sources.sort((a, b) => b.amount - a.amount),
    }));
}
