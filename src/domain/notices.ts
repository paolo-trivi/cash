import { STALE_DAYS, staleDays } from './bank-health';
import { shiftDays } from './dates';
import type { Account, Automation, PushPrefs, Recurring } from './model';
import { eur } from './money';
import { othersAccounts, REMINDER_DAYS, reminderDays } from './reminders';
import type { BudgetProgress } from './summary';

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
  accounts: (Pick<Account, 'id' | 'ownerId'> &
    Partial<
      Pick<
        Account,
        | 'child'
        | 'name'
        | 'kind'
        | 'isin'
        | 'nominal'
        | 'archived'
        | 'quotedAt'
        | 'maturity'
      >
    >)[];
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
const longDay = new Intl.DateTimeFormat('it-IT', {
  timeZone: 'UTC',
  weekday: 'long',
  day: 'numeric',
  month: 'long',
});
const dayMonth = new Intl.DateTimeFormat('it-IT', {
  timeZone: 'UTC',
  day: 'numeric',
  month: 'long',
});
const daysTo = (date: string, today: string) =>
  Math.round((Date.parse(date) - Date.parse(today)) / 86_400_000);
function when(date: string, today: string): string {
  const days = daysTo(date, today);
  if (days === 0) return 'oggi';
  if (days === 1) return 'domani';
  // Da una settimana in su il solo giorno può confondere.
  return (days < 7 ? weekday : longDay).format(new Date(date));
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
  const others = othersAccounts(data.accounts, memberId);
  const mine = data.recurring.filter((item) => !others.has(item.accountId));
  const expenses = mine.filter((item) => item.active && item.amount < 0);

  const due = mine
    .toSorted((a, b) => a.nextDate.localeCompare(b.nextDate))
    .flatMap((item) => {
      const left = daysTo(item.nextDate, today);
      const lead = reminderDays(item, prefs.dueDays).find(
        (days) => left <= days,
      );
      if (left < 0 || lead === undefined) return [];
      return {
        text:
          item.description +
          (item.active ? '' : ' (non attiva)') +
          `: ${when(item.nextDate, today)}` +
          (prefs.amounts
            ? `, ${item.variable ? 'circa ' : ''}${eur(Math.abs(item.amount))}`
            : ''),
        // Un promemoria più vicino comprende quelli più lontani.
        keys: REMINDER_DAYS.filter((days) => days >= lead).map(
          (days) => `due:${item.id}:${item.nextDate}:${days}`,
        ),
      };
    });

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

  /**
   * Un aggiornamento fermo si dice al terzo giorno, poi a due settimane e a
   * due mesi. La chiave tiene il giorno dell'ultima lettura riuscita, che non
   * cambia per tutto il guasto: così non si ripete ogni mattina.
   */
  const stale = (name: string, id: string, last: string): string[] => {
    const level = STALE_DAYS.findIndex(
      (limit) => staleDays(last, today) >= limit,
    );
    return level < 0
      ? []
      : STALE_DAYS.slice(level).map(
          (limit) => `${name}:${id}:${last.slice(0, 10)}:${limit}`,
        );
  };
  const stopped = [
    // Scaduta ha già il suo avviso; mai letta, l'errore è in Panoramica.
    ...data.connections.flatMap((item) => {
      const keys =
        item.memberId === memberId &&
        item.lastSyncAt &&
        daysTo(item.validUntil.slice(0, 10), today) >= 0
          ? stale('bank-stale', item.id, item.lastSyncAt)
          : [];
      return keys.length
        ? {
            text: `${item.bank}: non si aggiorna da ${staleDays(item.lastSyncAt!, today)} giorni`,
            keys,
          }
        : [];
    }),
    ...data.accounts.flatMap((item) => {
      const keys =
        !others.has(item.id) &&
        item.kind === 'investment' &&
        item.isin &&
        item.nominal &&
        !item.archived &&
        item.quotedAt &&
        !(item.maturity && item.maturity <= today)
          ? stale('quote-stale', item.id, item.quotedAt)
          : [];
      return keys.length
        ? {
            text: `Prezzo di «${item.name}» fermo dal ${dayMonth.format(new Date(item.quotedAt!.slice(0, 10)))}`,
            keys,
          }
        : [];
    }),
  ];

  const notice = (
    kind: Notice['kind'],
    path: string,
    lines: Line[],
    title: (count: number, fresh: Line[]) => string,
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
        title: title(fresh.length, fresh),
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
    ...notice('bank', '/conti', [...bank, ...stopped], (_, fresh) =>
      fresh.every((line) => bank.includes(line))
        ? 'Banca da rinnovare'
        : 'Aggiornamenti fermi',
    ),
  ];
}
