import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  findTwin,
  readReceipt,
  sameShop,
  usualCategory,
} from '../src/domain/receipts';
import { createApp } from '../worker/app';
import type { Env } from '../worker/env';
import { ORIGIN, testEnv } from './helpers';

const TODAY = '2027-01-01';
const sure = (value: unknown) => ({ value, confidence: 0.99 });
const read = {
  total: sure(25.96),
  printed: sure('25,96'),
  vouchers: sure(null),
  date: sure('2026-12-30'),
  merchant: sure('IPERMERCATO AZZURRO S.R.L.'),
  payment: sure('elettronico'),
};

describe('lettura dello scontrino', () => {
  it('compila importo, data, negozio e pagamento', () => {
    expect(readReceipt(read, TODAY)).toEqual({
      amount: 25_96,
      vouchers: 0,
      date: '2026-12-30',
      merchant: 'Ipermercato Azzurro',
      payment: 'card',
    });
    expect(
      readReceipt(
        { ...read, total: sure(1159.6), printed: sure('EUR 1.159,60') },
        TODAY,
      ).amount,
    ).toBe(1_159_60);
  });
  it('lascia vuoto ciò che non è sicuro', () => {
    const none = { amount: null, date: null, merchant: null, payment: null };
    expect(readReceipt({}, TODAY)).toMatchObject(none);
    // Le due letture del totale non coincidono.
    expect(
      readReceipt({ ...read, printed: sure('26,96') }, TODAY).amount,
    ).toBeNull();
    // Uno scontrino non può essere di domani.
    expect(
      readReceipt({ ...read, date: sure('2027-01-02') }, TODAY).date,
    ).toBeNull();
    expect(
      readReceipt({ ...read, total: sure(0), printed: sure('0,00') }, TODAY)
        .amount,
    ).toBeNull();
  });
  it('toglie i buoni pasto, se è sicuro', () => {
    expect(readReceipt({ ...read, vouchers: sure(16) }, TODAY)).toMatchObject({
      amount: 9_96,
      vouchers: 16_00,
    });
    expect(
      readReceipt({ ...read, vouchers: { value: 16, confidence: 0.4 } }, TODAY),
    ).toMatchObject({ amount: 25_96, vouchers: 0 });
    expect(readReceipt({ ...read, vouchers: sure(25.96) }, TODAY).amount).toBe(
      25_96,
    );
  });
});

describe('spesa già presente', () => {
  const item = (extra = {}) => ({
    amount: -25_96,
    date: '2026-12-30',
    description: 'Azzurro Citta',
    notes: '',
    transferId: null,
    imported: true,
    ...extra,
  });
  const spent = {
    amount: 25_96,
    date: '2026-12-30',
    merchant: 'Ipermercato Azzurro',
  };
  it('è sicura solo con lo stesso negozio e lo stesso giorno', () => {
    expect(findTwin(spent, [item()])?.sure).toBe(true);
    expect(findTwin(spent, [item({ date: '2026-12-31' })])?.sure).toBe(false);
    expect(findTwin(spent, [item({ description: 'Bar' })])?.sure).toBe(false);
  });
  it('preferisce lo stesso negozio al giorno più vicino', () => {
    const shop = item({ date: '2027-01-02' });
    expect(
      findTwin(spent, [item({ description: 'Libreria' }), shop])?.item,
    ).toBe(shop);
  });
  it('ignora altri importi, trasferimenti e date lontane', () => {
    expect(
      findTwin(spent, [
        item({ amount: 25_96 }),
        item({ amount: -25_95 }),
        item({ transferId: 't' }),
        item({ date: '2027-01-05' }),
        item({ imported: false, date: '2027-01-01' }),
      ]),
    ).toBeUndefined();
  });
  it('le parole generiche non bastano a dire che il negozio è lo stesso', () => {
    expect(sameShop('Farmacia Centrale', 'FARMACIA DEL CORSO')).toBe(false);
    expect(sameShop('Conad Centro', 'PAGAMENTO POS CONAD CITTA')).toBe(true);
  });
  it('propone la categoria usata di solito', () => {
    const past = (categoryId: string | null) => ({
      description: 'AZZURRO CITTA',
      categoryId,
    });
    expect(
      usualCategory('Ipermercato Azzurro', [past('spesa'), past(null)]),
    ).toBe('spesa');
    expect(
      usualCategory('Ipermercato Azzurro', [past('spesa'), past('casa')]),
    ).toBeNull();
  });
});

describe('foto dello scontrino', () => {
  let env: Env;
  let dispose: () => Promise<void>;
  const app = createApp(async () => 'anna@example.com');
  const PHOTO = 'data:image/jpeg;base64,/9j/4AAQ';
  const scan = (image: string, AI?: Env['AI']) =>
    app.request(
      `${ORIGIN}/api/receipts/scan`,
      {
        method: 'POST',
        headers: { Origin: ORIGIN, 'Content-Type': 'application/json' },
        body: JSON.stringify({ image }),
      },
      { ...env, AI },
    );
  beforeAll(async () => {
    ({ env, dispose } = await testEnv());
  });
  afterAll(() => dispose());

  it('passa la foto al modello e restituisce solo i dati', async () => {
    const run = vi.fn<NonNullable<Env['AI']>['run']>(async () => ({
      answers: { ...read, date: sure('2026-03-10') },
    }));
    const response = await scan(PHOTO, { run });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      amount: 25_96,
      date: '2026-03-10',
    });
    expect(run.mock.calls[0]![1]).toMatchObject({ images: [PHOTO] });
  });
  it('rifiuta ciò che non è una foto', async () => {
    const run = vi.fn();
    for (const image of ['', 'https://example.com/a.jpg', `${PHOTO}"`])
      expect((await scan(image, { run })).status).toBe(400);
    expect(run).not.toHaveBeenCalled();
  });
  it('se il modello non risponde, lo dice senza scrivere la foto nei log', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const response = await scan(PHOTO, {
      run: async () => {
        throw new Error(PHOTO);
      },
    });
    expect(response.status).toBe(502);
    expect(await response.json()).toMatchObject({
      error: expect.stringContaining('a mano'),
    });
    expect(JSON.stringify(log.mock.calls)).not.toContain('base64');
    log.mockRestore();
    expect((await scan(PHOTO)).status).toBe(404);
  });
});
