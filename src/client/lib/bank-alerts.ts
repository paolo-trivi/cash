import {
  dailyLate,
  HISTORY_DAYS,
  lostDays,
  STALE_DAYS,
  staleDays,
} from '@domain/bank-health';
import { localDate } from '@domain/dates';
import type {
  Account,
  Automation,
  BankAccount,
  BankConnection,
} from '@domain/model';
import { inScope, isChildScope, type Scope } from '@domain/owners';
import { dateIt, dateShort } from './format';

/** Da quanti giorni prima della fine si chiede di rinnovare l'autorizzazione. */
export const RENEW_DAYS = 14;
export const daysLeft = (
  connection: Pick<BankConnection, 'validUntil'>,
  now = new Date(),
) =>
  Math.floor((Date.parse(connection.validUntil) - now.getTime()) / 86_400_000);

/** Il conto di Cash che dovrebbe avere lo stesso saldo della banca. */
export const sameBalance = (accounts: Account[], row: BankAccount) => {
  const account = accounts.find((item) => item.id === row.accountId);
  return account &&
    row.balance !== null &&
    (account.kind === 'bank' || account.kind === 'savings')
    ? account
    : undefined;
};

/**
 * Da quanti giorni una banca non si legge, se sono abbastanza da dirlo. Un
 * aggiornamento può mancare senza un errore: la lettura non parte affatto.
 */
export const stalledFor = (
  connection: Pick<BankConnection, 'lastSyncAt'>,
  today = localDate(),
) => {
  const days = connection.lastSyncAt
    ? staleDays(connection.lastSyncAt, today)
    : 0;
  return days >= STALE_DAYS.at(-1)! ? days : 0;
};

export interface BankAlert {
  /** La frase intera, con ciò che c'è da fare. */
  text: string;
  /** Poche parole, per la riga «Da fare». */
  short: string;
  /** I movimenti non arrivano più, o stanno per smettere. */
  urgent: boolean;
}

/**
 * Chi guarda i soldi di un figlio vede solo le banche da cui arrivano: le
 * altre sono della famiglia, e si trovano nella sua vista.
 */
export function banksInScope(
  accounts: Account[],
  automation: Pick<Automation, 'connections' | 'bankAccounts' | 'dailyAt'>,
  scope: Scope,
) {
  if (!isChildScope(accounts, scope)) return { accounts, automation };
  const own = inScope(accounts, scope);
  const bankAccounts = automation.bankAccounts.filter((row) =>
    own.some((item) => item.id === row.accountId),
  );
  return {
    accounts: own,
    automation: {
      dailyAt: automation.dailyAt,
      bankAccounts,
      connections: automation.connections.filter((item) =>
        bankAccounts.some((row) => row.connectionId === item.id),
      ),
    },
  };
}

/** Quando una banca non si aggiorna più, sta per smettere o non torna. */
export function bankAlerts(
  accounts: Account[],
  automation: Pick<Automation, 'connections' | 'bankAccounts' | 'dailyAt'>,
  nameOf: (connection: BankConnection) => string,
  now = new Date(),
): BankAlert[] {
  const today = localDate(now);
  const { connections, bankAccounts, dailyAt } = automation;
  const alerts: BankAlert[] = [];
  const urgent = (text: string, short: string) =>
    alerts.push({ text, short, urgent: true });
  for (const item of connections) {
    const name = nameOf(item);
    const left = daysLeft(item, now);
    const until = item.validUntil.slice(0, 10);
    const still = stalledFor(item, today);
    if (item.lastError)
      urgent(`${name}: ${item.lastError}`, `${name} non si aggiorna`);
    else if (left < 0)
      urgent(
        `${name}: l’autorizzazione è scaduta.`,
        `${name}: autorizzazione scaduta`,
      );
    else if (left < RENEW_DAYS)
      urgent(
        `${name}: l’autorizzazione scade il ${dateIt(until)}.`,
        `${name}: da rinnovare entro il ${dateShort(until, today)}`,
      );
    else if (still)
      urgent(
        `${name}: non si aggiorna da ${still} giorni.`,
        `${name} ferma da ${still} giorni`,
      );
  }
  // Chi legge banche e prezzi ogni mattina si è fermato del tutto.
  const automatic =
    connections.length > 0 ||
    accounts.some((item) => item.isin && item.nominal && !item.archived);
  if (automatic && dailyLate(dailyAt, now)) {
    const since = dailyAt!.slice(0, 10);
    urgent(
      `L’aggiornamento del mattino non parte dal ${dateIt(since)}: banche e prezzi possono essere vecchi.`,
      `Banche e prezzi fermi dal ${dateShort(since, today)}`,
    );
  }
  // La banca non ridà i giorni più vecchi: vanno presi da un estratto conto.
  for (const row of bankAccounts) {
    const account = accounts.find((item) => item.id === row.accountId);
    if (account && !account.archived && lostDays(row.syncedTo, today))
      urgent(
        `«${account.name}»: la lettura è ferma dal ${dateIt(row.syncedTo!)} e la banca dà solo gli ultimi ${HISTORY_DAYS} giorni. Importa un estratto conto per i giorni che mancano.`,
        `«${account.name}»: mancano dei giorni`,
      );
  }
  // È la prova che nulla è doppio o manca.
  for (const row of bankAccounts) {
    const account = sameBalance(accounts, row);
    const connection = connections.find((item) => item.id === row.connectionId);
    if (account && !connection?.lastError && account.balance !== row.balance)
      alerts.push({
        text: `«${account.name}»: il saldo non coincide con quello della banca.`,
        short: `«${account.name}»: saldo diverso dalla banca`,
        urgent: false,
      });
  }
  return alerts;
}

/** Con una banca in errore si dice se le altre vanno: nessuno le cerca. */
export const othersFine = (connections: BankConnection[], now = new Date()) => {
  const failed = connections.filter(
    (item) => item.lastError || stalledFor(item, localDate(now)),
  );
  return (
    connections.some((item) => item.lastError) &&
    failed.length < connections.length
  );
};
