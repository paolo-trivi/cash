import { describe, expect, it } from 'vitest';
import { changedBalance } from '../src/domain/account-list';
import { MAX_CENTS, fieldEuro, parseEuro } from '../src/domain/money';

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
