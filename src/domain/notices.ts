import { shiftDays } from './dates';
import type { Account, Automation, PushPrefs, Recurring } from './model';
import { eur } from './money';
import type { BudgetProgress } from './summary';

/** Quanti giorni prima si ricorda una scadenza. */
const DUE_DAYS = 3;
/** Un rincaro più vecchio non è più una novità, per chi attiva ora gli avvisi. */
const INCREASE_DAYS = 14;
/** Sotto il 3% può essere solo il cambio di un abbonamento in dollari. */
const INCREASE_RATIO = 1.03;
const BUDGET_RATIO = 0.8;
/** Giorni prima della fine dell'autorizzazione: due avvisi, poi la scadenza. */
const BANK_DAYS = [0, 3, 14];
/** Una notifica ne mostra poche righe. */
const MAX_LINES = 4;

export interface Notice {
  kind: 'due' | 'increase' | 'budget' | 'bank';
  title: string;
  body: string;
  /** La sezione di Cash da aprire. */
  path: string;
  /** Ciò che si considera detto una volta inviata la notifica. */
  keys: string[];
}

export interface NoticeData {
  recurring: Recurring[];
  accounts: Pick<Account, 'id' | 'ownerId'>[];
  connections: Automation['connections'];
  /** Del mese in corso. */
  budgets: BudgetProgress[];
}

interface Line {
  text: string;
  keys: string[];
}

const weekday = new Intl.DateTimeFormat('it-IT', {
  timeZone: 'UTC',
  weekday: 'long',
  day: 'numeric',
});
const daysTo = (date: string, today: string) =>
  Math.round((Date.parse(date) - Date.parse(today)) / 86_400_000);
function when(date: string, today: string): string {
  const days = daysTo(date, today);
  if (days === 0) return 'oggi';
  return days === 1 ? 'domani' : weekday.format(new Date(date));
}

/**
 * Gli avvisi da mandare oggi a una persona, uno per tipo. Scadenze e rincari
 * riguardano i suoi conti e quelli comuni; la banca, solo chi la può rinnovare.
 */
export function notices(
  data: NoticeData,
  memberId: string,
  prefs: PushPrefs,
  sent: ReadonlySet<string>,
  today: string,
): Notice[] {
  const others = new Set(
    data.accounts
      .filter((item) => item.ownerId && item.ownerId !== memberId)
      .map((item) => item.id),
  );
  const expenses = data.recurring.filter(
    (item) => item.active && item.amount < 0 && !others.has(item.accountId),
  );

  const due = expenses
    .filter(
      (item) =>
        item.nextDate >= today && item.nextDate <= shiftDays(today, DUE_DAYS),
    )
    .sort((a, b) => a.nextDate.localeCompare(b.nextDate))
    .map((item) => ({
      text:
        `${item.description}: ${when(item.nextDate, today)}` +
        (prefs.amounts
          ? `, ${item.variable ? 'circa ' : ''}${eur(-item.amount)}`
          : ''),
      keys: [`due:${item.id}:${item.nextDate}`],
    }));

  const increase = expenses.flatMap((item) =>
    item.previousAmount !== null &&
    item.changedDate !== null &&
    item.changedDate >= shiftDays(today, -INCREASE_DAYS) &&
    item.amount < item.previousAmount * INCREASE_RATIO
      ? {
          text: prefs.amounts
            ? `${item.description}: da ${eur(-item.previousAmount)} a ${eur(-item.amount)}`
            : item.description,
          keys: [`increase:${item.id}:${item.previousAmount}:${item.amount}`],
        }
      : [],
  );

  const month = today.slice(0, 7);
  const budget = data.budgets.flatMap((item) => {
    const over = item.spent > item.budget;
    if (!over && item.spent < item.budget * BUDGET_RATIO) return [];
    const key = `budget:${item.categoryId}:${month}`;
    const left = item.budget - item.spent;
    return {
      text:
        `${item.name}: ` +
        (over
          ? `superato${prefs.amounts ? ` di ${eur(-left)}` : ''}`
          : prefs.amounts
            ? `restano ${eur(left)}`
            : `${Math.floor((item.spent / item.budget) * 100)}% speso`),
      // Dopo «superato» non serve più dire che è quasi finito.
      keys: over ? [`${key}:over`, `${key}:near`] : [`${key}:near`],
    };
  });

  const bank = data.connections.flatMap((item) => {
    const date = item.validUntil.slice(0, 10);
    const days = daysTo(date, today);
    const level = BANK_DAYS.findIndex((limit) => days <= limit);
    if (item.memberId !== memberId || level < 0) return [];
    return {
      text:
        days < 0
          ? `${item.bank}: l’autorizzazione è scaduta`
          : `${item.bank}: l’autorizzazione scade ${days > 1 ? `tra ${days} giorni` : when(date, today)}`,
      // Un avviso più urgente comprende quelli precedenti.
      keys: BANK_DAYS.slice(level).map(
        (limit) => `bank:${item.id}:${date}:${limit}`,
      ),
    };
  });

  const notice = (
    kind: Notice['kind'],
    path: string,
    lines: Line[],
    title: (count: number) => string,
  ): Notice[] => {
    const fresh = lines.filter((line) => !sent.has(line.keys[0]!));
    if (!prefs[kind] || !fresh.length) return [];
    // Mai «e altre 1»: con una sola in più si mostra quella.
    const shown =
      fresh.length > MAX_LINES ? fresh.slice(0, MAX_LINES - 1) : fresh;
    const rest = fresh.length - shown.length;
    return [
      {
        kind,
        path,
        title: title(fresh.length),
        body: [
          ...shown.map((line) => line.text),
          ...(rest ? [`e altre ${rest}`] : []),
        ].join('\n'),
        keys: fresh.flatMap((line) => line.keys),
      },
    ];
  };
  return [
    ...notice('due', '/scadenze', due, (count) =>
      count === 1 ? 'Scadenza in arrivo' : `${count} scadenze in arrivo`,
    ),
    ...notice('increase', '/scadenze', increase, (count) =>
      count === 1 ? 'Una spesa fissa è aumentata' : 'Spese fisse aumentate',
    ),
    ...notice('budget', '/budget', budget, () => 'Budget da tenere d’occhio'),
    ...notice('bank', '/conti', bank, () => 'Banca da rinnovare'),
  ];
}
