import { isIsoDate } from './dates';
import type { Transaction } from './model';
import { centsFromNumber, parseEuro } from './money';
import { normalizeDescription } from './rules';

/** Ciò che si legge su uno scontrino; `null` se non c'è o non è sicuro. */
export interface Receipt {
  /** Il totale, tolti i buoni pasto: quanto esce da un conto. */
  amount: number | null;
  /** La parte pagata con buoni pasto. */
  vouchers: number;
  date: string | null;
  merchant: string | null;
  payment: 'cash' | 'card' | null;
}

/** I campi chiesti al modello, che risponde `null` per ciò che non è scritto. */
export const RECEIPT_FIELDS = {
  total: {
    type: 'number',
    decimals: 2,
    instructions:
      'Totale complessivo dello scontrino. Non il contante consegnato, il resto, il subtotale o l’IVA.',
  },
  // Lo stesso totale letto in un altro modo: se non coincidono, non è sicuro.
  printed: {
    type: 'text',
    maxLength: 20,
    instructions:
      'Il totale complessivo copiato esattamente come è stampato, per esempio 1.234,50. null se non è stampato.',
  },
  vouchers: {
    type: 'number',
    decimals: 2,
    instructions:
      'Importo pagato con buoni pasto o ticket restaurant. null se non ce ne sono. Non i buoni sconto.',
  },
  date: {
    type: 'date',
    instructions:
      'Data di emissione dello scontrino, in ordine giorno, mese, anno.',
  },
  merchant: {
    type: 'text',
    maxLength: 80,
    instructions:
      'Insegna o nome breve del negozio, senza indirizzo e ragione sociale. Non il nome della banca. null se non è scritto.',
  },
  payment: {
    type: 'enum',
    enum: ['contanti', 'elettronico'],
    instructions:
      'contanti, oppure elettronico se pagato con carta o bancomat. null se non è scritto.',
  },
} as const;

type Answers = Partial<
  Record<
    keyof typeof RECEIPT_FIELDS,
    { value?: unknown; confidence?: number } | undefined
  >
>;

const COMPANY =
  /[\s,]+(?:s\.?\s?r\.?\s?l\.?(?:\s?s\.?)?|s\.?\s?p\.?\s?a\.?|s\.?\s?n\.?\s?c\.?|s\.?\s?a\.?\s?s\.?)$/i;
const shopName = (text: string) => {
  const name = normalizeDescription(text).replace(COMPANY, '');
  return name === name.toUpperCase()
    ? name
        .toLowerCase()
        .replace(/(^|[\s.(-])\p{L}/gu, (letter) => letter.toUpperCase())
    : name;
};

/** Interpreta le risposte del modello, scartando ciò che non torna. */
export function readReceipt(answers: Answers, today: string): Receipt {
  const number = (value: unknown) =>
    typeof value === 'number' && value > 0 ? centsFromNumber(value) : undefined;
  const { total, printed, vouchers, date, merchant, payment } = answers;
  const cents = number(total?.value);
  const copied =
    typeof printed?.value === 'string'
      ? parseEuro(printed.value.replace(/eur(?:o)?/i, ''))
      : undefined;
  const sure = cents !== undefined && cents === copied ? cents : undefined;
  const meal =
    (vouchers?.confidence ?? 0) >= 0.8 ? (number(vouchers?.value) ?? 0) : 0;
  // Pagato tutto con i buoni: dal conto non esce nulla, decide chi guarda.
  const used = sure !== undefined && meal < sure ? meal : 0;
  const day = date?.value;
  const name = typeof merchant?.value === 'string' ? merchant.value : '';
  return {
    amount: sure === undefined ? null : sure - used,
    vouchers: used,
    date:
      typeof day === 'string' && isIsoDate(day) && day <= today ? day : null,
    merchant: /\p{L}{2}/u.test(name) ? shopName(name) : null,
    payment:
      payment?.value === 'contanti'
        ? 'cash'
        : payment?.value === 'elettronico'
          ? 'card'
          : null,
  };
}

/** Parole che non distinguono un negozio da un altro. */
const COMMON = new Set(
  'pagamento pagamenti carta carte credito debito bancomat presso effettuato mediante italia supermercato supermercati ipermercato ristorante trattoria pizzeria farmacia negozio mercato alimentari centro commerciale piazza viale corso spesa acquisto'.split(
    ' ',
  ),
);
const names = (text: string) =>
  new Set(
    (text.toLowerCase().match(/\p{L}{4,}/gu) ?? []).filter(
      (word) => !COMMON.has(word),
    ),
  );

/** Vero se due descrizioni nominano lo stesso negozio. */
export function sameShop(first: string, second: string): boolean {
  const known = names(second);
  return [...names(first)].some((word) => known.has(word));
}

const DAY = 86_400_000;
const distance = (a: string, b: string) =>
  Math.abs(Date.parse(a) - Date.parse(b)) / DAY;

/** Fra la data dello scontrino e quella della banca passano pochi giorni. */
export const TWIN_DAYS = 5;

/**
 * Il movimento che potrebbe già essere questa spesa: arrivato dalla banca, su
 * qualunque conto, oppure scritto da un familiare lo stesso giorno.
 */
export function findTwin<
  T extends Pick<
    Transaction,
    'amount' | 'date' | 'description' | 'notes' | 'transferId' | 'imported'
  >,
>(
  spent: { amount: number; date: string; merchant: string },
  transactions: T[],
): { item: T; sure: boolean } | undefined {
  const [best] = transactions
    .filter(
      (item) =>
        item.amount === -spent.amount &&
        !item.transferId &&
        distance(item.date, spent.date) <= (item.imported ? TWIN_DAYS : 1),
    )
    .map((item) => ({
      item,
      sameName: sameShop(spent.merchant, `${item.description} ${item.notes}`),
    }))
    .sort(
      (a, b) =>
        Number(b.sameName) - Number(a.sameName) ||
        distance(a.item.date, spent.date) - distance(b.item.date, spent.date),
    );
  // Chi prende il caffè ogni giorno nello stesso bar paga sempre uguale: senza
  // lo stesso giorno, decide chi guarda.
  return (
    best && {
      item: best.item,
      sure: best.sameName && best.item.date === spent.date,
    }
  );
}

/** La categoria usata di solito per lo stesso negozio. */
export function usualCategory(
  merchant: string,
  transactions: Pick<Transaction, 'description' | 'categoryId'>[],
): string | null {
  const counts = new Map<string, number>();
  let total = 0;
  for (const { description, categoryId } of transactions) {
    if (!categoryId || !sameShop(merchant, description)) continue;
    total += 1;
    counts.set(categoryId, (counts.get(categoryId) ?? 0) + 1);
  }
  const [best] = [...counts].sort(([, a], [, b]) => b - a);
  return best && best[1] / total >= 0.75 ? best[0] : null;
}
