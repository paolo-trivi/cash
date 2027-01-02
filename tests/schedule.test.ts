import { describe, expect, it } from 'vitest';
import {
  dueGroups,
  dueTotals,
  endLabel,
  REGISTER_DAYS,
  registerNow,
} from '../src/domain/schedule';
import { shiftDays } from '../src/domain/dates';

const today = '2027-01-02';
const due = (nextDate: string, extra: object = {}) => ({
  nextDate,
  active: true,
  matchText: null,
  ...extra,
});

describe('totale di un mese', () => {
  it('separa quanto c’è da pagare da quanto deve arrivare', () => {
    expect(
      dueTotals([{ amount: -890_00 }, { amount: 2350_00 }, { amount: -45_50 }]),
    ).toEqual({ toPay: 935_50, toReceive: 2350_00 });
  });

  it('senza entrate o senza uscite l’altra parte è zero', () => {
    expect(dueTotals([{ amount: -74_00 }])).toEqual({
      toPay: 74_00,
      toReceive: 0,
    });
    expect(dueTotals([{ amount: 100 }])).toEqual({ toPay: 0, toReceive: 100 });
    expect(dueTotals([])).toEqual({ toPay: 0, toReceive: 0 });
  });
});

describe('«Registra» in evidenza', () => {
  it('solo se la scadenza è in ritardo o vicina', () => {
    expect(registerNow(due('2026-12-20'), today)).toBe(true);
    expect(registerNow(due(today), today)).toBe(true);
    expect(registerNow(due(shiftDays(today, REGISTER_DAYS)), today)).toBe(true);
    expect(registerNow(due(shiftDays(today, REGISTER_DAYS + 1)), today)).toBe(
      false,
    );
    expect(registerNow(due('2027-04-30'), today)).toBe(false);
  });

  it('non per quelle che Cash riconosce da solo, finché non tardano', () => {
    const matched = { matchText: 'palestra demo' };
    expect(registerNow(due('2027-01-03', matched), today)).toBe(false);
    expect(registerNow(due('2026-12-20', matched), today)).toBe(true);
  });

  it('mai per quelle sospese', () => {
    expect(registerNow(due('2026-12-20', { active: false }), today)).toBe(
      false,
    );
  });
});

describe('gruppi per data', () => {
  it('prima in ritardo, poi i mesi, in fondo le sospese', () => {
    const groups = dueGroups(
      [
        due('2026-09-01', { active: false }),
        due('2027-04-30'),
        due('2027-01-27'),
        // Attesa nei movimenti: per qualche giorno non è ancora in ritardo.
        due('2026-12-30', { matchText: 'palestra demo' }),
        due('2027-01-05'),
        due('2027-01-01'),
      ],
      today,
    );
    expect(
      groups.map(({ key, items }) => [key, items.map((item) => item.nextDate)]),
    ).toEqual([
      ['late', ['2027-01-01']],
      ['2026-12', ['2026-12-30']],
      ['2027-01', ['2027-01-05', '2027-01-27']],
      ['2027-04', ['2027-04-30']],
      ['paused', ['2026-09-01']],
    ]);
  });

  it('non mostra gruppi vuoti', () => {
    expect(dueGroups([], today)).toEqual([]);
    expect(dueGroups([due('2027-01-05')], today)).toHaveLength(1);
  });
});

describe('fine di una scadenza', () => {
  it.each([
    ['ancora da venire', '2028-12-03', true, 'finisce il'],
    ['la prossima è l’ultima', '2027-01-03', true, 'finisce il'],
    ['passata e chiusa', '2026-12-03', false, 'finita il'],
    ['passata ma ancora attiva', '2026-12-03', true, 'doveva finire il'],
  ])('%s', (_, lastDate, active, label) =>
    expect(endLabel({ nextDate: '2027-01-03', lastDate, active })).toBe(label),
  );
});
