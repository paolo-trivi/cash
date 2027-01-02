import { describe, expect, it } from 'vitest';
import {
  axisTicks,
  chartSummary,
  dateTicks,
  monthInText,
  yearMarks,
} from '../src/client/lib/charts';
import { axisEuro } from '../src/client/lib/format';
import { eur } from '../src/domain/money';
import { periodMonths } from '../src/domain/periods';

/** Gli spazi che non vanno a capo, qui, si leggono come spazi normali. */
const plain = (text: string) => text.replaceAll('\u00a0', ' ');
const euro = (cents: number) => plain(eur(cents));

describe('grafici', () => {
  it('scrive i numeri sugli assi in un solo formato, senza «K»', () => {
    const written = [
      0, 500_00, 1_000_00, 1_500_00, 2_000_00, 8_200_00, 82_000_00, -82_000_00,
      -500_00, 1_200_000_00,
    ].map((cents) => plain(axisEuro(cents)));
    expect(written).toEqual([
      '0 €',
      '500 €',
      '1.000 €',
      '1.500 €',
      '2 mila €',
      '8,2 mila €',
      '82 mila €',
      '−82 mila €',
      '−500 €',
      '1,2 mln €',
    ]);
    // Un importo sotto l'euro non diventa «−0 €».
    expect(plain(axisEuro(-20))).toBe('0 €');
    expect(axisEuro(-82_000_00)).not.toContain(' ');
  });

  it('sceglie righe tonde che contengono tutti i valori', () => {
    expect(axisTicks(0, 6_762_19).map((cents) => cents / 100)).toEqual([
      0, 2000, 4000, 6000, 8000,
    ]);
    expect(
      axisTicks(-104_900_00, -75_700_00).map((cents) => cents / 100),
    ).toEqual([-110_000, -100_000, -90_000, -80_000, -70_000]);
    expect(axisTicks(0, 0)).toEqual([0, 100]);
    for (const [low, high] of [
      [-3_12, 4_50],
      [99_000_00, 101_500_00],
      [0, 1],
      [-5_000_00, 0],
    ] as const) {
      const ticks = axisTicks(low, high);
      expect(ticks[0]).toBeLessThanOrEqual(low);
      expect(ticks.at(-1)).toBeGreaterThanOrEqual(high);
      expect(ticks.length).toBeLessThanOrEqual(7);
      // Due righe con la stessa scritta non si distinguono.
      expect(new Set(ticks.map(axisEuro)).size).toBe(ticks.length);
    }
  });

  it('scrive sotto la linea inizi di mese, o giorni se il tratto è breve', () => {
    expect(dateTicks('2026-01-02', '2027-01-02', 4)).toEqual([
      '2026-04-01',
      '2026-07-01',
      '2026-10-01',
      '2027-01-01',
    ]);
    expect(dateTicks('2022-03-10', '2027-01-02', 4)).toEqual([
      '2024-01-01',
      '2026-01-01',
    ]);
    expect(dateTicks('2026-12-20', '2027-01-02', 3)).toEqual([
      '2026-12-20',
      '2026-12-27',
      '2027-01-02',
    ]);
    expect(dateTicks('2027-01-01', '2027-01-02', 4)).toEqual([
      '2027-01-01',
      '2027-01-02',
    ]);
    expect(dateTicks('2027-01-02', '2027-01-02', 4)).toEqual(['2027-01-02']);
  });

  it('scrive l’anno dove comincia, senza sovrapporlo', () => {
    const marks = (period: string) => [...yearMarks(periodMonths(period))];
    expect(marks('2026-02-01_2027-01-31')).toEqual([
      ['2026-02', '2026'],
      ['2027-01', '2027'],
    ]);
    expect(marks('2026-12-01_2027-11-30')).toEqual([['2027-01', '2027']]);
    expect(marks('2026')).toEqual([]);
    expect(marks('2026-03')).toEqual([]);
  });

  it('dice il grafico a parole: minimo, massimo e ultimo valore', () => {
    const points = [
      { when: 'novembre 2026', value: 300_00 },
      { when: 'dicembre 2026', value: 1_250_50 },
      { when: 'gennaio 2027', value: 420_00 },
    ];
    expect(chartSummary(points, euro)).toBe(
      'Minimo 300,00 € (novembre 2026), massimo 1.250,50 € (dicembre 2026), ultimo valore 420,00 € (gennaio 2027).',
    );
    expect(chartSummary(points.slice(0, 1), euro)).toBe(
      '300,00 € (novembre 2026).',
    );
    expect(
      chartSummary(
        points.map((point) => ({ ...point, value: 5_00 })),
        euro,
      ),
    ).toBe('Sempre 5,00 €, da novembre 2026 a gennaio 2027.');
    expect(chartSummary([], euro)).toBe('Nessun valore.');
    expect(monthInText('2027-01')).toBe('gennaio 2027');
  });
});
