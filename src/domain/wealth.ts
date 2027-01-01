import { isoDate, shiftDays, shiftMonth } from './dates';
import type { Account, AccountValue, Coupon, Purchase, Wealth } from './model';
import { daysBetween } from './periods';

/** Ritenuta sulle cedole dei titoli di Stato italiani. */
const NET_OF_TAX = 0.875;
/** Scarto massimo fra la data della cedola e il suo accredito. */
const PAYMENT_DAYS = 10;
/** Oltre, il grafico tiene un punto ogni qualche giorno. */
const MAX_POINTS = 366;

type Valued = Pick<Account, 'id' | 'kind' | 'balance' | 'openingBalance'>;
type History = Pick<Wealth, 'values' | 'moves' | 'created'>;

interface Timeline {
  account: Valued;
  /** Prima di questo giorno il valore non è noto. */
  from: string;
  at: (date: string) => number;
}

/**
 * Il valore del conto in un giorno qualsiasi. Il saldo di un conto si ricava dai
 * suoi movimenti; un investimento segue i valori salvati. Prima del primo dato
 * vale quello più vecchio che si conosce.
 */
function timeline(account: Valued, history: History, today: string): Timeline {
  const moves = history.moves.filter((item) => item.accountId === account.id);
  const moved = (date: string) =>
    moves.reduce(
      (sum, item) => (item.date <= date ? sum + item.amount : sum),
      0,
    );
  const values =
    account.kind === 'investment'
      ? history.values.filter((item) => item.accountId === account.id)
      : [];
  const born = history.created[account.id] ?? today;
  const first = values[0]?.date ?? moves[0]?.date ?? born;
  return {
    account,
    from: account.kind !== 'investment' && born < first ? born : first,
    at: (date) => {
      // Oggi coincide sempre con il saldo mostrato nelle altre sezioni.
      if (date >= today) return account.balance;
      const value = values.findLast((item) => item.date <= date) ?? values[0];
      if (!value) return account.openingBalance + moved(date);
      return value.price === null ? value.amount + moved(date) : value.amount;
    },
  };
}

/** I giorni del grafico, dal primo a oggi compresi. */
function sampleDays(from: string, today: string): string[] {
  const span = Math.max(0, daysBetween(from, today));
  const step = Math.ceil((span + 1) / MAX_POINTS);
  const days: string[] = [];
  for (let back = 0; back <= span; back += step)
    days.push(shiftDays(today, -back));
  return days.reverse();
}

export interface WealthPoint {
  date: string;
  net: number;
  available: number;
  investments: number;
  debts: number;
}
export interface WealthHistory {
  points: WealthPoint[];
  /** Da quando si conosce il valore di tutti i conti. */
  knownFrom: string;
  /** I conti di cui manca una parte del periodo, e da quando si conoscono. */
  partial: { id: string; from: string }[];
}

/** Il patrimonio giorno per giorno, da `from` o dal primo giorno noto. */
export function wealthHistory(
  accounts: Valued[],
  history: History,
  today: string,
  from = '',
): WealthHistory {
  const lines = accounts.map((account) => timeline(account, history, today));
  const starts = lines.map((line) => line.from).sort();
  const oldest = starts[0] ?? today;
  const start = from > oldest ? from : oldest;
  return {
    points: sampleDays(start < today ? start : today, today).map((date) => {
      const point = { date, net: 0, available: 0, investments: 0, debts: 0 };
      for (const { account, at } of lines) {
        const value = at(date);
        point.net += value;
        if (account.kind === 'investment') point.investments += value;
        else if (account.kind === 'loan') point.debts += value;
        else point.available += value;
      }
      return point;
    }),
    knownFrom: starts.at(-1) ?? today,
    partial: lines
      .filter((line) => line.from > start)
      .map((line) => ({ id: line.account.id, from: line.from })),
  };
}

export interface ValuePoint {
  date: string;
  value: number;
  price: number | null;
  source: AccountValue['source'] | null;
}
/** I valori salvati di un investimento, con quello di oggi in fondo. */
export function valueHistory(
  account: Valued,
  history: History,
  today: string,
  from = '',
): ValuePoint[] {
  const { at } = timeline(account, history, today);
  const points: ValuePoint[] = history.values
    .filter(
      (item) =>
        item.accountId === account.id && item.date >= from && item.date < today,
    )
    .map(({ date, price, source }) => ({
      date,
      value: at(date),
      price,
      source,
    }));
  return [
    ...points,
    { date: today, value: account.balance, price: null, source: null },
  ];
}

/** Le date di stacco fra due giorni, contando indietro dalla scadenza. */
function couponDates(
  maturity: string,
  months: number,
  from: string,
  to: string,
): string[] {
  const dates: string[] = [];
  const day = Number(maturity.slice(8));
  for (let back = 0; ; back += months) {
    const month = shiftMonth(maturity.slice(0, 7), -back);
    const [year, value] = month.split('-').map(Number) as [number, number];
    const last = new Date(Date.UTC(year, value, 0)).getUTCDate();
    const date = isoDate(year, value, Math.min(day, last))!;
    if (date <= from) return dates.reverse();
    if (date <= to) dates.push(date);
  }
}

/** La cedola netta; la prima senza la parte maturata prima dell'acquisto. */
function estimatedCoupon(
  purchases: Purchase[],
  date: string,
  rate: number,
  months: number,
): number {
  const start = `${shiftMonth(date.slice(0, 7), -months)}-${date.slice(8)}`;
  // Il 30 agosto non ha un 30 febbraio: un giorno in più o in meno non conta.
  const days = months * 30.4375;
  const gross = purchases.reduce((sum, { date: bought, nominal }) => {
    if (!bought || !nominal || bought >= date) return sum;
    const share =
      bought > start ? Math.min(1, daysBetween(bought, date) / days) : 1;
    return sum + (nominal * rate * share) / 100;
  }, 0);
  return Math.round(gross * NET_OF_TAX);
}

const words = (text: string) => text.toLocaleLowerCase('it');

/** Le cedole e i dividendi di questo investimento trovati nei movimenti. */
function paidCoupons(
  account: Account,
  accounts: Account[],
  coupons: Coupon[],
): Coupon[] {
  const name = words(account.incomeMatch ?? '');
  const isin = words(account.isin ?? '');
  // Senza un nome da cercare si è certi solo se l'intestatario ne ha uno solo.
  const alone =
    accounts.filter(
      (item) => item.kind === 'investment' && item.ownerId === account.ownerId,
    ).length === 1;
  return coupons.filter((item) => {
    const text = words(item.text);
    if (isin && text.includes(isin)) return true;
    if (name) return text.includes(name);
    return (
      alone &&
      accounts.find((other) => other.id === item.accountId)?.ownerId ===
        account.ownerId
    );
  });
}

export interface InvestmentResult {
  /** Quanto è stato pagato; `null` se non è ancora stato scritto. */
  paid: number | null;
  /** Valore di oggi meno quanto pagato, senza cedole. */
  gain: number | null;
  coupons: { date: string; amount: number; estimated: boolean }[];
  received: number;
  estimated: number;
  /** Nominale del conto senza un acquisto corrispondente. */
  missingNominal: number;
  /** Possono mancare cedole incassate prima dei movimenti in Cash. */
  incomplete: boolean;
}

export function investmentResult(
  account: Account,
  accounts: Account[],
  wealth: Wealth,
  today: string,
): InvestmentResult {
  const purchases = wealth.purchases.filter(
    (item) => item.accountId === account.id,
  );
  // Il denaro trasferito sul conto è già un versamento.
  const transferred = wealth.moves.reduce(
    (sum, item) =>
      item.accountId === account.id ? sum + item.transferred : sum,
    0,
  );
  const first = wealth.values.find((item) => item.accountId === account.id);
  const fromZero = first?.price === null && first.amount === 0;
  const total =
    purchases.reduce((sum, item) => sum + item.amount, 0) + transferred;
  const paid = (purchases.length || fromZero) && total > 0 ? total : null;

  const coupons = paidCoupons(account, accounts, wealth.coupons).map(
    ({ date, amount }) => ({ date, amount, estimated: false }),
  );
  const dates = purchases.flatMap((item) => (item.date ? [item.date] : []));
  const bought = dates.sort()[0];
  const owned = new Set(
    accounts
      .filter(
        (item) =>
          item.ownerId === account.ownerId &&
          (item.kind === 'bank' || item.kind === 'savings'),
      )
      .map((item) => item.id),
  );
  // I movimenti sono in ordine di data: da qui le cedole si vedono davvero.
  const covered =
    wealth.moves.find((item) => owned.has(item.accountId))?.date ?? today;
  const { couponRate: rate, couponMonths: months, maturity } = account;
  const known = Boolean(rate && months && maturity);
  if (bought && rate && months && maturity)
    for (const date of couponDates(maturity, months, bought, today)) {
      if (
        date >= covered ||
        coupons.some(
          (item) =>
            !item.estimated &&
            Math.abs(daysBetween(item.date, date)) <= PAYMENT_DAYS,
        )
      )
        continue;
      const amount = estimatedCoupon(purchases, date, rate, months);
      if (amount > 0) coupons.push({ date, amount, estimated: true });
    }
  const sum = (estimated: boolean) =>
    coupons.reduce(
      (all, item) => (item.estimated === estimated ? all + item.amount : all),
      0,
    );
  const nominal = purchases.reduce((all, item) => all + (item.nominal ?? 0), 0);
  return {
    paid,
    gain: paid === null ? null : account.balance - paid,
    coupons: coupons.sort((a, b) => b.date.localeCompare(a.date)),
    received: sum(false),
    estimated: sum(true),
    missingNominal:
      purchases.length && account.nominal
        ? Math.max(0, account.nominal - nominal)
        : 0,
    incomplete:
      purchases.length === 0 ||
      purchases.some((item) => !item.date) ||
      (Boolean(bought && bought < covered) &&
        (!known || purchases.some((item) => !item.nominal))),
  };
}

/** «31/12/2025 61,20» per riga; lancia un errore con la riga sbagliata. */
export function parsePastValues(
  text: string,
  today: string,
): { date: string; value: number }[] {
  const rows = new Map<string, number>();
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    const match =
      /^\s*(?:(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})|(\d{4})-(\d{2})-(\d{2}))[\s;]+([\d.,]+)\s*[€%]?\s*$/.exec(
        line,
      );
    const date =
      match &&
      (match[4]
        ? isoDate(Number(match[4]), Number(match[5]), Number(match[6]))
        : isoDate(Number(match[3]), Number(match[2]), Number(match[1])));
    const number = match?.[7] ?? '';
    // La virgola è sempre dei decimali; un punto solo, se non separa migliaia.
    const plain = number.includes(',')
      ? number.replace(/\./g, '').replace(',', '.')
      : /^\d{1,3}(\.\d{3})+$/.test(number)
        ? number.replace(/\./g, '')
        : number;
    const value = Number(plain);
    if (!date || date > today || !(value > 0))
      throw new Error(
        `Riga non valida: «${line.trim().slice(0, 40)}». Scrivi data e valore, per esempio 31/12/2025 61,20.`,
      );
    rows.set(date, value);
  }
  return [...rows].map(([date, value]) => ({ date, value }));
}
