import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { Bootstrap, TaxReturn } from '../src/domain/model';
import { type PageText, readTaxForm } from '../src/domain/tax-form';
import { readTaxPhotos } from '../src/domain/tax-photo';
import {
  guessTaxYear,
  memberFor,
  readRates,
  refundForecast,
  type TaxRow,
  yearlyRefund,
} from '../src/domain/tax-refunds';
import { createApp } from '../worker/app';
import type { Env } from '../worker/env';
import { ORIGIN, testEnv } from './helpers';

const sheet = (rows: TaxRow[], summary = {}) => ({
  taxYear: 2025,
  taxCode: null,
  rows,
  summary,
  refund: null,
});
const rate = (row: TaxRow, taxYear = 2025) =>
  readRates(sheet([row]), taxYear).rates[0];

describe('rate del Quadro E', () => {
  const spent = 10_000;
  it.each([
    // [rigo, anno, tipologia, percentuale, rata, atteso %, rata, rate]
    ['E41', 2016, undefined, undefined, 10, 50, 10, 10],
    ['E41', 2025, undefined, undefined, 1, 36, 1, 10],
    ['E41', 2025, undefined, 3, 1, 50, 1, 10],
    ['E41', 2023, 6, undefined, 3, 70, 3, 5],
    ['E41', 2021, 15, undefined, 5, 90, 5, 10],
    ['E41', 2022, 15, undefined, 4, 60, 4, 10],
    ['E41', 2022, 16, undefined, 4, 110, 4, 4],
    ['E41', 2022, 16, undefined, 3, 110, 3, 10],
    ['E61', 2019, 13, undefined, 7, 50, 7, 10],
    ['E61', 2021, 4, undefined, 5, 65, 5, 10],
    ['E62', 2021, 30, undefined, 5, 110, 5, 5],
    ['E62', 2024, 30, 2, 2, 70, 2, 10],
    ['E56', 2022, 1, undefined, 4, 50, 4, 5],
  ])(
    '%s del %i, tipologia %s, casella %s',
    (
      line,
      year,
      kind,
      rateCode,
      installment,
      percent,
      number,
      installments,
    ) => {
      const row = { line, year, kind, rateCode, installment, spent };
      expect(rate(row)).toMatchObject({
        year,
        percent,
        installment: number,
        installments,
      });
      expect(readRates(sheet([row]), 2025).doubts).toEqual([]);
    },
  );
  it('ricava l’anno dalla rata dove il modello non lo chiede', () => {
    expect(rate({ line: 'E57', installment: 4, spent })).toMatchObject({
      year: 2022,
      percent: 50,
      installments: 10,
    });
    expect(rate({ line: 'E6', installment: 3, spent })).toMatchObject({
      year: 2023,
      percent: 19,
      installments: 4,
    });
  });
  it('si fida dell’anno, e dice se la rata letta non torna', () => {
    const { rates, doubts } = readRates(
      sheet([{ line: 'E41', year: 2018, installment: 3, spent }]),
      2025,
    );
    expect(rates[0]).toMatchObject({ installment: 8 });
    expect(doubts).toHaveLength(1);
  });
  it('non inventa ciò che manca', () => {
    const { rates, doubts } = readRates(
      sheet([
        { line: 'E41', year: 2018 },
        { line: 'E42', spent },
        { line: 'E43', year: 1018, spent },
      ]),
      2025,
    );
    expect(rates).toEqual([]);
    expect(doubts).toHaveLength(3);
  });
  it('confronta le rate con il 730-3', () => {
    const rows = [{ line: 'E41', year: 2020, installment: 6, spent: 24_350 }];
    // 24.350 € in dieci rate fanno 2.435 €, la metà è 1.217,50 €.
    expect(readRates(sheet(rows, { 29: 1218 }), 2025)).toMatchObject({
      verified: true,
      doubts: [],
    });
    const wrong = readRates(sheet(rows, { 29: 900 }), 2025);
    expect(wrong.verified).toBe(false);
    expect(wrong.doubts[0]).toContain('rigo 29');
    // Righi che il 730-3 conta e che non si sono letti.
    expect(readRates(sheet(rows, { 29: 1218, 31: 400 }), 2025).verified).toBe(
      false,
    );
    expect(readRates(sheet(rows), 2025).verified).toBe(false);
  });
  it('aggiunge le spese sanitarie divise quest’anno', () => {
    expect(readRates(sheet([], { 136: 900 }), 2025).rates).toMatchObject([
      { percent: 19, installment: 1, installments: 4, spent: 900_00 },
    ]);
  });
  it('trova l’anno dai righi, se sono d’accordo', () => {
    const row = (year: number, installment: number) => ({
      line: 'E41',
      year,
      installment,
    });
    expect(guessTaxYear([row(2018, 8), row(2020, 6)])).toBe(2025);
    expect(guessTaxYear([row(2018, 8), row(2020, 5)])).toBeNull();
    expect(guessTaxYear([])).toBeNull();
  });
  it('propone la persona dal codice fiscale, senza tirare a indovinare', () => {
    const anna = { name: 'Anna' };
    const elsa = { name: 'Elsa Prova' };
    expect(memberFor('PRVLSE80A41H501X', [anna, elsa])).toBe(elsa);
    expect(memberFor('PRVNNA80A41H501X', [anna, elsa])).toBe(anna);
    expect(memberFor('PRVNNA80A41H501X', [anna, { name: 'Anna B.' }])).toBe(
      undefined,
    );
    expect(memberFor(null, [anna])).toBe(undefined);
  });
});

describe('rimborsi futuri', () => {
  const saved = (year: number, memberId = 'a', extra = {}): TaxReturn => ({
    id: `${memberId}${year}`,
    memberId,
    year,
    refund: null,
    rates: [
      {
        description: 'Mobili',
        year: 2023,
        spent: 5000_00,
        percent: 50,
        installment: 8,
        installments: 10,
        ...extra,
      },
    ],
  });
  it('la rata si arrotonda all’euro prima della percentuale', () => {
    expect(
      yearlyRefund({ spent: 1234_00, percent: 50, installments: 10 }),
    ).toBe(61_50);
  });
  it('si ferma all’ultima rata', () => {
    const years = refundForecast([saved(2026)], 2026);
    expect(years.map(({ year, total }) => [year, total])).toEqual([
      [2027, 250_00],
      [2028, 250_00],
    ]);
    expect(years[1]!.sources[0]).toMatchObject({
      installment: 10,
      until: 2028,
    });
    expect(
      refundForecast([saved(2026, 'a', { installment: 10 })], 2026),
    ).toEqual([]);
  });
  it('usa solo l’ultimo 730 di ognuno e somma le persone', () => {
    const years = refundForecast(
      [saved(2025), saved(2026), saved(2026, 'b')],
      2026,
    );
    expect(years.map(({ year, total }) => [year, total])).toEqual([
      [2027, 500_00],
      [2028, 500_00],
    ]);
  });
  it('non mostra gli anni passati', () => {
    expect(
      refundForecast([saved(2024)], 2026).map((item) => item.year),
    ).toEqual([2026]);
  });
});

/** Etichette del modello ufficiale, con le coordinate in punti. */
const LABELS: [string, number, number][] = [
  ['E4', 28.7, 138.9],
  ['E5', 28.7, 162.9],
  ['E6', 299.2, 67.1],
  ['E41', 28.9, 450.4],
  ['E42', 28.9, 474.4],
  ['E43', 28.9, 498.3],
  ['E56', 28.7, 630.6],
  ['E57', 302.4, 630.6],
  ['E59', 316.7, 654.6],
  ['E61', 28.9, 701.9],
  ['E62', 28.9, 726],
];
const at = (text: string, x: number, y: number): PageText => ({
  text,
  x,
  y,
  width: text.length * 5,
});
const quadroE = (taxCode: string, ...values: PageText[]) => [
  ...LABELS.map(([text, x, y]) => at(text, x, y)),
  ...[458.4, 482.4, 506.3].map((y) => at(',00', 530, y)),
  at(taxCode, 360, 24),
  ...values,
];
const prospetto = [
  at(
    'Detrazione spese per interventi di recupero del patrimonio edilizio e per misure antisismiche',
    52,
    577,
  ),
  at('600', 380, 577),
  at(',00', 399, 577),
  at('200', 458, 577),
  at('MODELLO 730-3 Redditi 2025', 128, 57),
];
const rimborso = [
  at('IMPORTO CHE SARA’ RIMBORSATO DAL DATORE DI LAVORO', 54, 158),
  at('1.234', 530, 170),
  at('IMPORTO CHE SARA’ RIMBORSATO DAL DATORE DI LAVORO', 54, 385),
  at('999', 530, 397),
];

describe('lettura del PDF', () => {
  const pages = [
    quadroE(
      'PRVNNA80A41H501X',
      at('2020', 52, 458),
      at('6', 420, 458),
      at('12.000', 496, 458),
    ),
    // Un secondo modulo della stessa persona non è un'altra persona.
    quadroE('PRVNNA80A41H501X'),
    quadroE(
      'PRVLSE80A41H501X',
      at('2', 52, 458),
      at('0', 60, 458),
      at('2', 68, 458),
      at('4', 76, 458),
      at('2', 420, 458),
      at('4.000,00', 490, 458),
    ),
    prospetto,
    rimborso,
  ];
  it('legge le caselle per posizione e divide le due persone', () => {
    const [first, second, ...others] = readTaxForm(pages);
    expect(others).toEqual([]);
    expect(first).toMatchObject({
      taxYear: 2025,
      taxCode: 'PRVNNA80A41H501X',
      rows: [{ line: 'E41', year: 2020, installment: 6, spent: 12_000 }],
      summary: { 29: 600 },
      refund: 1234,
    });
    expect(second).toMatchObject({
      rows: [{ line: 'E41', year: 2024, installment: 2, spent: 4000 }],
      summary: { 29: 200 },
      refund: null,
    });
    expect(readRates(first!, 2025).verified).toBe(true);
    expect(readRates(second!, 2025).verified).toBe(true);
  });
  it('regge una stampa rimpicciolita', () => {
    const small = pages.map((page) =>
      page.map((item) => ({
        ...item,
        x: 20 + item.x * 0.9,
        y: 15 + item.y * 0.9,
        width: item.width * 0.9,
      })),
    );
    expect(readTaxForm(small)[0]).toMatchObject({
      rows: [{ year: 2020, installment: 6, spent: 12_000 }],
      summary: { 29: 600 },
      refund: 1234,
    });
  });
  it('si ferma se il modello è un altro', () => {
    expect(readTaxForm([])).toEqual([]);
    expect(readTaxForm([prospetto])).toEqual([]);
    const moved = quadroE('').map((item) =>
      item.text === 'E43' ? { ...item, y: item.y + 12 } : item,
    );
    expect(readTaxForm([moved])).toEqual([]);
  });
});

const sure = (value: unknown, confidence = 0.99) => ({ value, confidence });
const PAGE = {
  E41_year: sure(2020),
  E41_installment: sure(6),
  E41_spent: sure(12_000),
  E41_rateCode: sure(7, 0.67),
  s29: sure(900, 0.5),
};
describe('lettura delle foto', () => {
  it('unisce le pagine e scarta ciò che non è sicuro', () => {
    expect(
      readTaxPhotos([
        PAGE,
        { tax_year: sure(2025), s29: sure(600), refund: sure(1234) },
      ]),
    ).toEqual({
      taxYear: 2025,
      taxCode: null,
      rows: [{ line: 'E41', year: 2020, installment: 6, spent: 12_000 }],
      summary: { 29: 600 },
      refund: 1234,
    });
    expect(readTaxPhotos([{}]).rows).toEqual([]);
  });
});

describe('API dei rimborsi', () => {
  let env: Env;
  let dispose: () => Promise<void>;
  const app = createApp(async () => 'anna@example.com');
  const call = (
    method: string,
    path: string,
    body?: unknown,
    extra: Partial<Env> = {},
  ) =>
    app.request(
      `${ORIGIN}/api${path}`,
      {
        method,
        headers: { Origin: ORIGIN, 'Content-Type': 'application/json' },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      },
      { ...env, ...extra },
    );
  const state = async () =>
    (await (await call('GET', '/bootstrap')).json()) as Bootstrap;
  const rates = [
    {
      description: 'Mobili',
      year: 2022,
      spent: 5000_00,
      percent: 50,
      installment: 4,
      installments: 10,
    },
  ];
  beforeAll(async () => {
    ({ env, dispose } = await testEnv());
  });
  afterAll(() => dispose());

  it('salva, sostituisce lo stesso anno ed elimina', async () => {
    const { me } = await state();
    const value = { memberId: me.id, year: 2026, refund: 1234_00, rates };
    expect((await call('PUT', '/tax-returns', value)).status).toBe(204);
    expect((await state()).taxReturns).toEqual([
      { id: expect.any(String), ...value },
    ]);
    const next = { ...value, refund: null, rates: [] };
    expect((await call('PUT', '/tax-returns', next)).status).toBe(204);
    const { taxReturns } = await state();
    expect(taxReturns).toMatchObject([next]);
    await call('PUT', '/tax-returns', value);
    const path = `/tax-returns/${taxReturns[0]!.id}`;
    expect((await call('DELETE', path)).status).toBe(204);
    expect((await call('DELETE', path)).status).toBe(404);
    expect(
      await env.DB.prepare('SELECT count(*) AS n FROM tax_rates').first('n'),
    ).toBe(0);
  });
  it('rifiuta una rata impossibile', async () => {
    const { me } = await state();
    const bad = [{ ...rates[0]!, installment: 11 }];
    expect(
      (
        await call('PUT', '/tax-returns', {
          memberId: me.id,
          year: 2026,
          refund: null,
          rates: bad,
        })
      ).status,
    ).toBe(400);
  });
  it('segue la persona quando due voci si uniscono', async () => {
    const { me } = await state();
    const body = { name: 'Elsa', email: null, accountIds: [] };
    const created = await call('POST', '/members', body);
    const { id } = (await created.json()) as { id: string };
    for (const [memberId, year, refund] of [
      [id, 2025, 1],
      [id, 2026, 2],
      [me.id, 2026, 3],
    ] as const)
      await call('PUT', '/tax-returns', { memberId, year, refund, rates });
    // Con un 730 non si elimina per sbaglio.
    expect((await call('DELETE', `/members/${id}`)).status).toBe(409);
    const merged = await call('PUT', `/members/${id}`, {
      ...body,
      email: 'anna@example.com',
      merge: true,
    });
    expect(merged.status).toBe(204);
    expect(
      (await state()).taxReturns.map((item) => [
        item.memberId,
        item.year,
        item.refund,
      ]),
    ).toEqual([
      [me.id, 2026, 3],
      [me.id, 2025, 1],
    ]);
  });
  it('legge le foto una per una e non le scrive nei log', async () => {
    const photo = 'data:image/jpeg;base64,AAAA';
    const run = vi.fn<NonNullable<Env['AI']>['run']>(async () => ({
      answers: PAGE,
    }));
    const body = { images: [photo, photo] };
    const response = await call('POST', '/tax-returns/scan', body, {
      AI: { run },
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      rows: [{ line: 'E41', spent: 12_000 }],
    });
    expect(run).toHaveBeenCalledTimes(2);
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const failed = await call('POST', '/tax-returns/scan', body, {
      AI: {
        run: async () => {
          throw new Error(photo);
        },
      },
    });
    expect(failed.status).toBe(502);
    expect(JSON.stringify(log.mock.calls)).not.toContain('base64');
    log.mockRestore();
    expect((await call('POST', '/tax-returns/scan', body)).status).toBe(404);
    expect(
      (await call('POST', '/tax-returns/scan', { images: [] })).status,
    ).toBe(400);
  });
});
