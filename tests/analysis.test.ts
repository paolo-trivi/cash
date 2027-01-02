import { describe, expect, it } from 'vitest';
import { newestFirst } from '../src/client/lib/charts';
import { lastMonths, periodMonths, quickPeriods } from '../src/domain/periods';

describe('analisi', () => {
  it('parte dagli ultimi dodici mesi, la stessa scelta rapida', () => {
    const start = lastMonths('2027-01-02', 12);
    expect(start).toBe('2026-02-01_2027-01-31');
    expect(periodMonths(start)).toHaveLength(12);
    expect(
      quickPeriods('2027-01-02').find(({ label }) => label === 'Ultimi 12 mesi')
        ?.value,
    ).toBe(start);
    // A dicembre coincidono con l'anno.
    expect(lastMonths('2026-12-15', 12)).toBe('2026');
  });

  it('mette nella tabella il mese più recente per primo', () => {
    const months = periodMonths('2026-11-01_2027-01-31').map((month) => ({
      month,
    }));
    expect(newestFirst(months).map(({ month }) => month)).toEqual([
      '2027-01',
      '2026-12',
      '2026-11',
    ]);
    // L'ordine dei grafici non cambia.
    expect(months[0]!.month).toBe('2026-11');
  });
});
