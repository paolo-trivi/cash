import { shiftDays } from './dates';
import type { Account, Recurring } from './model';

/** I giorni di anticipo fra cui scegliere. */
export const REMINDER_DAYS = [0, 1, 3, 7, 14, 30];
/** La scadenza non si ricorda mai, qualunque sia la scelta generale. */
export const NEVER = -1;

/**
 * I conti di altre persone: le loro scadenze non riguardano `memberId`. Quelli
 * dei figli riguardano tutti, perché loro non ricevono avvisi.
 */
export const othersAccounts = (
  accounts: (Pick<Account, 'id' | 'ownerId'> &
    Partial<Pick<Account, 'child'>>)[],
  memberId: string,
): Set<string> =>
  new Set(
    accounts
      .filter(
        (item) => item.ownerId && !item.child && item.ownerId !== memberId,
      )
      .map((item) => item.id),
  );

/**
 * Quanti giorni prima ricordare una scadenza, dal più vicino. Conta la scelta
 * fatta sulla scadenza; senza, le entrate e le scadenze non attive tacciono.
 */
export function reminderDays(item: Recurring, dueDays: number[]): number[] {
  if (item.remindDays !== null)
    return item.remindDays === NEVER ? [] : [item.remindDays];
  return item.active && item.amount < 0
    ? [...dueDays].sort((a, b) => a - b)
    : [];
}

/** Il giorno del prossimo promemoria da `from` in poi, se ce n'è uno. */
export const nextReminder = (
  item: Recurring,
  dueDays: number[],
  from: string,
): string | undefined =>
  reminderDays(item, dueDays)
    .map((days) => shiftDays(item.nextDate, -days))
    .filter((date) => date >= from)
    .sort()[0];
