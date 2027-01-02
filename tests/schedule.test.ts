import { describe, expect, it } from 'vitest';
import { dueGroups } from '../src/domain/schedule';

const today = '2027-01-02';
const due = (nextDate: string, extra: object = {}) => ({
  nextDate,
  active: true,
  matchText: null,
  ...extra,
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
