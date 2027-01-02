import type { Account, Me, Member } from '@domain/model';
import { FAMILY, scopes, type Scope } from '@domain/owners';

/**
 * La vista scelta: di chi sono i conti da guardare, in tutta l'app. Vale per
 * chi l'ha scelta e per quel giorno; poi si riparte da quella del profilo.
 */
export interface ChosenView {
  scope: Scope;
  memberId: string;
  day: string;
}

/** La scheda ricorda la vista anche se la pagina si ricarica. */
const KEY = 'cash:vista';

export function parseView(
  saved: string | null,
  today: string,
): ChosenView | undefined {
  try {
    const view = JSON.parse(saved ?? 'null') as Partial<ChosenView> | null;
    return typeof view?.scope === 'string' &&
      typeof view.memberId === 'string' &&
      view.day === today
      ? { scope: view.scope, memberId: view.memberId, day: view.day }
      : undefined;
  } catch {
    return undefined;
  }
}

export const readView = (today: string) =>
  parseView(sessionStorage.getItem(KEY), today);

export const saveView = (view: ChosenView | undefined) =>
  view
    ? sessionStorage.setItem(KEY, JSON.stringify(view))
    : sessionStorage.removeItem(KEY);

/**
 * La vista che vale adesso. Se la persona non c'è più, o non ha più conti, si
 * torna a tutta la famiglia.
 */
export function currentScope(
  view: ChosenView | undefined,
  me: Pick<Me, 'id' | 'home'>,
  accounts: Pick<Account, 'ownerId'>[],
  members: Pick<Member, 'id' | 'name' | 'child'>[],
): Scope {
  const scope = view?.memberId === me.id ? view.scope : me.home;
  return scopes(accounts, members).some((item) => item.value === scope)
    ? scope
    : FAMILY;
}
