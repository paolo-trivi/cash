import { describe, expect, it } from 'vitest';
import type { Account, Wealth } from '../src/domain/model';
import {
  investmentResult,
  parsePastValues,
  valueHistory,
  wealthHistory,
} from '../src/domain/wealth';
import { readQuote } from '../worker/automation';

const TODAY = '2026-12-31';
const account = (id: string, extra: Partial<Account> = {}): Account => ({
  id,
  name: id,
  kind: 'bank',
  bank: null,
  ownerId: 'anna',
  child: false,
  openingBalance: 0,
  inChildName: null,
  archived: false,
  isin: null,
  nominal: null,
  debitAccountId: null,
  balance: 0,
  count: 0,
  quotedAt: null,
  incomeMatch: null,
  couponRate: null,
  couponMonths: null,
  maturity: null,
  ...extra,
});
const wealth = (extra: Partial<Wealth> = {}): Wealth => ({
  values: [],
  purchases: [],
  coupons: [],
  moves: [],
  created: {},
  ...extra,
});
const move = (
  accountId: string,
  date: string,
  amount: number,
  transferred = 0,
) => ({ accountId, date, amount, transferred });
const bond = account('btp', {
  kind: 'investment',
  isin: 'IT0001234567',
  nominal: 2000_00,
  balance: 1500_00,
  openingBalance: 1500_00,
  couponRate: 1,
  couponMonths: 6,
  maturity: '2040-06-30',
});
const quote = (date: string, price: number, source: 'quote' | 'past') => ({
  accountId: 'btp',
  date,
  amount: 2000 * price,
  price,
  source,
});

describe('patrimonio nel tempo', () => {
  const bank = account('conto', { openingBalance: 100_00, balance: 130_00 });
  const history = wealth({
    values: [
      quote('2026-12-29', 70, 'quote'),
      quote('2026-12-30', 74, 'quote'),
    ],
    moves: [
      move('conto', '2026-12-27', 50_00),
      move('conto', '2026-12-30', -20_00),
    ],
    created: { conto: '2026-12-30', btp: '2026-12-28' },
  });

  it('ricava i conti dai movimenti e i titoli dai valori salvati', () => {
    const { points, knownFrom, partial } = wealthHistory(
      [bank, bond],
      history,
      TODAY,
    );
    expect(points.map((item) => [item.date, item.available, item.net])).toEqual(
      [
        ['2026-12-27', 150_00, 1550_00],
        ['2026-12-28', 150_00, 1550_00],
        ['2026-12-29', 150_00, 1550_00],
        ['2026-12-30', 130_00, 1610_00],
        [TODAY, 130_00, 1630_00],
      ],
    );
    expect(knownFrom).toBe('2026-12-29');
    expect(partial).toEqual([{ id: 'btp', from: '2026-12-29' }]);
  });

  it('su periodi lunghi dirada i giorni ma tiene oggi', () => {
    const { points } = wealthHistory(
      [bank],
      wealth({ moves: [move('conto', '2016-01-01', 30_00)] }),
      TODAY,
    );
    expect(points.length).toBeLessThanOrEqual(366);
    expect(points.at(-1)).toMatchObject({ date: TODAY, net: 130_00 });
  });

  it('somma i movimenti ai valori scritti a mano', () => {
    const fund = account('fondo', {
      kind: 'investment',
      openingBalance: 20_00,
      balance: 120_00,
    });
    const values = [
      { date: '2026-12-01', amount: 0 },
      { date: '2026-12-20', amount: 20_00 },
    ].map((item) => ({
      ...item,
      accountId: 'fondo',
      price: null,
      source: 'manual' as const,
    }));
    const data = wealth({
      values,
      moves: [move('fondo', '2026-12-10', 100_00, 100_00)],
    });
    expect(valueHistory(fund, data, TODAY).map((item) => item.value)).toEqual([
      0, 120_00, 120_00,
    ]);
    // Partito da zero: i trasferimenti sono tutto ciò che è stato versato.
    expect(investmentResult(fund, [fund], data, TODAY)).toMatchObject({
      paid: 100_00,
      gain: 20_00,
    });
  });
});

describe('guadagno e cedole', () => {
  const bank = account('conto');
  const coupon = (date: string, text = 'Cedole su DEMO') => ({
    accountId: 'conto',
    date,
    amount: 17_50,
    text,
  });
  const data = wealth({
    purchases: [
      {
        accountId: 'btp',
        date: '2024-12-30',
        nominal: 1000_00,
        amount: 900_00,
      },
      { accountId: 'btp', date: null, nominal: 1000_00, amount: 800_00 },
    ],
    moves: [move('conto', '2026-01-10', 1_00)],
    coupons: [coupon('2026-06-30'), coupon('2026-12-30')],
  });

  it('stima solo le cedole prima dei movimenti', () => {
    const result = investmentResult(bond, [bank, bond], data, TODAY);
    expect(result).toMatchObject({
      paid: 1700_00,
      gain: -200_00,
      received: 35_00,
      // 1% di 1.000 € al netto del 12,5%, a giugno e dicembre 2025.
      estimated: 17_50,
      missingNominal: 0,
      // Un acquisto è senza data.
      incomplete: true,
    });
    expect(result.coupons.map((item) => [item.date, item.estimated])).toEqual([
      ['2026-12-30', false],
      ['2026-06-30', false],
      ['2025-12-30', true],
      ['2025-06-30', true],
    ]);
  });

  it('della prima cedola conta solo la parte dopo l’acquisto', () => {
    const late = wealth({
      ...data,
      purchases: [
        { accountId: 'btp', date: '2025-09-29', nominal: 2000_00, amount: 1 },
      ],
    });
    const { estimated, incomplete } = investmentResult(
      bond,
      [bank, bond],
      late,
      TODAY,
    );
    // Metà semestre di 17,50 €.
    expect(estimated).toBeGreaterThan(8_50);
    expect(estimated).toBeLessThan(9_00);
    expect(incomplete).toBe(false);
  });

  it('con due titoli assegna le cedole solo per nome o codice', () => {
    const other = account('altro', { kind: 'investment' });
    const all = [bank, bond, other];
    const received = (item: Account, coupons: Wealth['coupons']) =>
      investmentResult(item, all, { ...data, coupons }, TODAY).received;
    expect(received(bond, data.coupons)).toBe(0);
    expect(received(bond, [coupon('2026-06-30', 'cedola IT0001234567')])).toBe(
      17_50,
    );
    expect(received({ ...other, incomeMatch: 'demo' }, data.coupons)).toBe(
      35_00,
    );
  });

  it('senza acquisti non inventa un guadagno', () => {
    expect(
      investmentResult(bond, [bond], wealth({ values: data.values }), TODAY),
    ).toMatchObject({ paid: null, gain: null, incomplete: true });
  });
});

describe('scheda del titolo', () => {
  const row = (label: string, value: string) =>
    `<tr><td>\n<span class="t-text">\n<strong>${label}</strong>\n</span>\n</td>\n<td>\n<span class="t-text -right">\n${value}\t</span>\n</td>\n</tr>`;
  const page = (extra = '') =>
    `IT0001234567 <span class="-formatPrice">\n<strong>61,20</strong></span>
    Ultimo Contratto:\n<strong>30/12/26&nbsp;&nbsp;17.27.04</strong>
    ${row('Struttura Bond', 'Plain Vanilla')}${row('Scadenza', '30/04/45')}
    ${row('Periodicit&agrave; cedola', 'Semestrale')}
    ${row('Tasso Cedola Periodale', '0,75')}${row('Indicizzazione', extra)}`;

  it('legge prezzo, giorno del contratto e cedola fissa', () => {
    expect(readQuote(page(), 'IT0001234567', '2027-01-01')).toEqual({
      price: 61.2,
      date: '2026-12-30',
      coupon: { rate: 0.75, months: 6, maturity: '2045-04-30' },
    });
  });
  it('non stima le cedole indicizzate e rifiuta un altro titolo', () => {
    expect(readQuote(page('Inflazione'), 'IT0001234567', '2027-01-01')).toEqual(
      { price: 61.2, date: '2026-12-30' },
    );
    expect(readQuote(page(), 'IT0007654321', '2027-01-01')).toBeUndefined();
  });
});

describe('valori passati', () => {
  it('legge date e numeri come li scrive un foglio di calcolo', () => {
    expect(
      parsePastValues(
        '31/12/2025\t61,20\n\n2026-01-02; 61.5\n05/01/2026 1.234,50 €\n6/1/2026 5.200',
        TODAY,
      ),
    ).toEqual([
      { date: '2025-12-31', value: 61.2 },
      { date: '2026-01-02', value: 61.5 },
      { date: '2026-01-05', value: 1234.5 },
      { date: '2026-01-06', value: 5200 },
    ]);
  });
  it.each(['31/02/2025 61', '31/12/2025', '01/01/2099 61', 'ciao'])(
    'rifiuta «%s»',
    (line) => {
      expect(() => parsePastValues(line, TODAY)).toThrow('Riga non valida');
    },
  );
});
