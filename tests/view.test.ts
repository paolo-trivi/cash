import { describe, expect, it } from 'vitest';
import { shouldWelcome } from '../src/client/lib/first-visit';
import { currentScope, parseView } from '../src/client/lib/view';

const TODAY = '2027-01-02';

describe('vista ricordata', () => {
  const view = { scope: 'di:p2', memberId: 'p1', day: TODAY };

  it('vale ricaricando la pagina, fino alla fine del giorno', () => {
    const saved = JSON.stringify(view);
    expect(parseView(saved, TODAY)).toEqual(view);
    expect(parseView(saved, '2027-01-03')).toBeUndefined();
  });

  it('ignora ciò che non capisce', () => {
    for (const saved of [null, '', '{', 'null', '"di:p2"', '{"scope":1}'])
      expect(parseView(saved, TODAY)).toBeUndefined();
  });

  const me = { id: 'p1', home: 'di:p1' };
  const accounts = [{ ownerId: 'p1' }, { ownerId: 'p2' }, { ownerId: null }];
  const members = [
    { id: 'p1', name: 'Anna', child: false },
    { id: 'p2', name: 'Bruno', child: false },
  ];

  it('vince sulla vista del profilo, che vale finché non si sceglie', () => {
    expect(currentScope(undefined, me, accounts, members)).toBe('di:p1');
    expect(currentScope(view, me, accounts, members)).toBe('di:p2');
    // Anche «Famiglia» è una scelta.
    expect(currentScope({ ...view, scope: '' }, me, accounts, members)).toBe(
      '',
    );
  });

  it('di un’altra persona sullo stesso dispositivo non conta', () => {
    const bruno = { id: 'p2', home: '' };
    expect(currentScope(view, bruno, accounts, members)).toBe('');
  });

  it('se la persona non c’è più si torna a tutta la famiglia', () => {
    expect(
      currentScope(view, me, accounts.toSpliced(1, 1), members.slice(0, 1)),
    ).toBe('');
  });
});

describe('benvenuto', () => {
  const signs = {
    seen: false,
    hasAccounts: true,
    choseHome: false,
    usedEye: false,
    reminded: false,
  };

  it('compare a chi entra la prima volta', () => {
    expect(shouldWelcome(signs)).toBe(true);
  });

  it('una volta sola, e mai a chi conosce già ciò che spiega', () => {
    for (const key of ['seen', 'choseHome', 'usedEye', 'reminded'] as const)
      expect(shouldWelcome({ ...signs, [key]: true })).toBe(false);
  });

  it('non si somma al benvenuto dell’archivio vuoto', () => {
    expect(shouldWelcome({ ...signs, hasAccounts: false })).toBe(false);
  });
});
