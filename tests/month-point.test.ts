import { describe, expect, it } from 'vitest';
import { monthPoint } from '../src/client/lib/month-point';

describe('a che punto è il mese', () => {
  it('conta i giorni passati, oggi compreso', () => {
    expect(monthPoint('2027-01', '2027-01-02')).toMatchObject({
      day: 2,
      days: 31,
    });
    expect(monthPoint('2026-02', '2026-02-14')?.percent).toBe(50);
    expect(monthPoint('2028-02', '2028-02-29')).toEqual({
      day: 29,
      days: 29,
      percent: 100,
    });
  });
  it('tace per i mesi finiti o non cominciati', () => {
    expect(monthPoint('2026-12', '2027-01-02')).toBeUndefined();
    expect(monthPoint('2027-02', '2027-01-02')).toBeUndefined();
    expect(monthPoint('2026-01', '2027-01-02')).toBeUndefined();
  });
});
