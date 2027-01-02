import { describe, expect, it } from 'vitest';
import {
  bankStatus,
  byHand,
  changedBalance,
  groupAccounts,
} from '../src/domain/account-list';
import { MAX_CENTS, fieldEuro, parseEuro } from '../src/domain/money';

const members = [
  { id: 'giulia', name: 'Giulia', child: false },
  { id: 'leo', name: 'Leo', child: true },
  { id: 'marco', name: 'Marco', child: false },
];
const account = (id: string, ownerId: string | null, archived = false) => ({
  id,
  ownerId,
  archived,
});

describe('conti per intestatario', () => {
  const accounts = [
    account('comune', null),
    account('vecchio', null, true),
    account('leo', 'leo'),
    account('leo-vecchio', 'leo', true),
    account('marco', 'marco'),
    account('giulia', 'giulia'),
  ];

  it('mette prima i propri, poi quelli di tutti, infine i figli', () => {
    const order = (me: string) =>
      groupAccounts(accounts, members, me).groups.map((group) => group.name);
    expect(order('giulia')).toEqual([
      'Giulia',
      'Tutta la famiglia',
      'Marco',
      'Leo',
    ]);
    expect(order('marco')).toEqual([
      'Marco',
      'Tutta la famiglia',
      'Giulia',
      'Leo',
    ]);
  });

  it('tiene gli archiviati a parte, senza toglierli dalla somma', () => {
    const { groups, archived } = groupAccounts(accounts, members, 'giulia');
    expect(archived.map((item) => item.id)).toEqual(['vecchio', 'leo-vecchio']);
    for (const group of groups)
      expect(group.accounts.some((item) => item.archived)).toBe(false);
    const leo = groups.find((group) => group.ownerId === 'leo')!;
    expect(leo.child).toBe(true);
    expect(leo.accounts.map((item) => item.id)).toEqual(['leo']);
    expect(leo.owned.map((item) => item.id)).toEqual(['leo', 'leo-vecchio']);
  });

  it('non mostra il gruppo di chi ha solo conti archiviati', () => {
    const { groups, archived } = groupAccounts(
      [account('marco', 'marco', true)],
      members,
      'giulia',
    );
    expect(groups).toEqual([]);
    expect(archived).toHaveLength(1);
  });
});

describe('conti aggiornati a mano', () => {
  const row = { accountId: 'comune', connectionId: 'banca' };
  const automation = (connections: { id: string }[]) =>
    ({ bankAccounts: [row], connections }) as Parameters<typeof byHand>[1];

  it('sono conti e carte senza una banca collegata', () => {
    const linked = automation([{ id: 'banca' }]);
    expect(byHand({ id: 'comune', kind: 'bank' }, linked)).toBe(false);
    expect(byHand({ id: 'carta', kind: 'card' }, linked)).toBe(true);
    expect(byHand({ id: 'contanti', kind: 'cash' }, linked)).toBe(false);
  });

  it('comprendono quelli di una banca scollegata', () => {
    expect(byHand({ id: 'comune', kind: 'bank' }, automation([]))).toBe(true);
  });
});

describe('riga sulle banche', () => {
  it('conta le banche e quelle da controllare', () => {
    expect(bankStatus(3, 1, false)).toEqual({
      text: '3 banche collegate',
      warning: '1 da controllare',
      connect: false,
    });
    expect(bankStatus(1, 0, false)).toEqual({
      text: '1 banca collegata',
      connect: false,
    });
  });

  it('senza banche apre la procedura, anche se lasciata a metà', () => {
    expect(bankStatus(0, 0, false)).toEqual({
      text: 'Nessuna banca collegata',
      connect: true,
    });
    expect(bankStatus(0, 0, true)).toEqual({
      text: 'Collegamento della banca da finire',
      connect: true,
    });
  });
});

describe('saldo nel modulo del conto', () => {
  it('si legge in formato italiano', () => {
    expect(fieldEuro(4_333_31)).toBe('4.333,31');
    expect(fieldEuro(-136_351_20)).toBe('-136.351,20');
    expect(fieldEuro(1_234_567_08)).toBe('1.234.567,08');
    expect(fieldEuro(999_99)).toBe('999,99');
    expect(fieldEuro(-4)).toBe('-0,04');
    expect(fieldEuro(0)).toBe('0,00');
  });

  it('se nessuno lo tocca, non parte', () => {
    for (const cents of [
      0,
      -4,
      999_99,
      1_000_00,
      4_333_31,
      -136_351_20,
      MAX_CENTS,
      -MAX_CENTS,
    ])
      expect(changedBalance(parseEuro(fieldEuro(cents))!, cents)).toEqual({});
  });

  it('se cambia, parte il valore scritto, con o senza punto', () => {
    for (const text of ['5.000,10', '5000,10', '5000.10'])
      expect(changedBalance(parseEuro(text)!, 4_333_31)).toEqual({
        balance: 5_000_10,
      });
    // Anche portarlo a zero è una modifica.
    expect(changedBalance(parseEuro('0,00')!, 4_333_31)).toEqual({
      balance: 0,
    });
  });
});
