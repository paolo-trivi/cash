import { isoDate } from './dates';
import { parseEuro } from './money';
import { normalizeDescription } from './rules';

export interface PaypalReceipt {
  /** Codice transazione o, per le rate, piano e data. */
  id: string;
  date: string;
  merchant: string;
  /** Centesimi addebitati sul conto bancario. */
  amount: number;
  notes: string;
}

const MONTHS = 'gen feb mar apr mag giu lug ago set ott nov dic'.split(' ');
const ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  euro: '€',
};

/** Il testo visibile di un'email HTML, su una riga sola. */
export const htmlText = (html: string): string =>
  html
    .replace(/<(style|script|head)\b[\s\S]*?<\/\1\s*>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&(#x[\da-f]+|#\d+|[a-z]+);/gi, (whole, name: string) => {
      const lower = name.toLowerCase();
      if (!lower.startsWith('#')) return ENTITIES[lower] ?? whole;
      const code = lower.startsWith('#x')
        ? parseInt(lower.slice(2), 16)
        : Number(lower.slice(1));
      return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : ' ';
    })
    .replace(/[\p{Cf}\u{34f}]/gu, '')
    .replace(/\s+/g, ' ')
    .trim();

function longDate(text: string | undefined): string | undefined {
  const match = /^(\d{1,2}) (\p{L}{3})\p{L}* (\d{4})$/u.exec(text ?? '');
  const month = match ? MONTHS.indexOf(match[2]!.toLowerCase()) + 1 : 0;
  return match && month
    ? isoDate(Number(match[3]), month, Number(match[1]))
    : undefined;
}
const merchantName = (text: string | undefined) =>
  normalizeDescription((text ?? '').replace(/(\.{3}|…)\s*$/, '')).slice(0, 200);

const MONEY = String.raw`(\d[\d.]*,\d{2})`;
const DATE = String.raw`(\d{1,2} \p{L}+ \d{4})`;

/**
 * Legge una ricevuta PayPal in italiano: pagamento, autorizzazione o rata di
 * «Paga in 3 rate». Restituisce undefined per ogni altro messaggio e per gli
 * acquisti che non toccano il conto bancario.
 */
export function parsePaypalReceipt(html: string): PaypalReceipt | undefined {
  const text = htmlText(html);

  const instalment = new RegExp(
    `pagamento di ${MONEY} € EUR per il tuo piano Paga in 3 rate con (.+?)\\.? Il pagamento è stato addebitato sul metodo di pagamento \\(Conto bancario\\).*?Inviato in data ${DATE}`,
    'u',
  ).exec(text);
  if (instalment) {
    const amount = parseEuro(instalment[1]!);
    const date = longDate(instalment[3]);
    const merchant = merchantName(instalment[2]);
    if (!amount || !date || !merchant) return undefined;
    const left = new RegExp(`Saldo attuale ${MONEY} €`).exec(text);
    const plan = /plan_id=([\da-f-]{10,64})/i.exec(html)?.[1];
    return {
      id: `rata:${plan ?? merchant}:${date}:${amount}`,
      date,
      merchant,
      amount,
      notes: `Rata PayPal «Paga in 3 rate»${left ? `, restano ${left[1]} €` : ''}`,
    };
  }

  const payment = new RegExp(
    `Hai (?:pagato|autorizzato un pagamento di) \\d[\\d.]*,\\d{2} \\S+ [A-Z]{3} a (.+?) Commerciante .*?Data transazione ${DATE}`,
    'u',
  ).exec(text);
  const id = /Codice transazione: ([A-Z\d]{10,20})/.exec(text)?.[1];
  // Conta la quota presa dal conto: il resto può venire dal saldo PayPal o,
  // per un acquisto in valuta, l'importo può essere diverso da quello in euro.
  const charged = new RegExp(
    `Conto (?:corrente|bancario) \\S*\\d{3,4} ${MONEY} € EUR`,
  ).exec(text);
  const amount = charged ? parseEuro(charged[1]!) : undefined;
  const date = longDate(payment?.[2]);
  const merchant = merchantName(payment?.[1]);
  return id && amount && date && merchant
    ? { id, date, merchant, amount, notes: '' }
    : undefined;
}

/**
 * Vero se il messaggio ha l'aria di una ricevuta che tocca il conto in banca.
 * Serve quando `parsePaypalReceipt` non la legge: PayPal può aver cambiato
 * formato. Gli acquisti pagati con il saldo PayPal restano fuori, come sempre.
 */
export function looksLikeReceipt(html: string): boolean {
  const text = htmlText(html);
  return (
    /Codice transazione|Paga in 3 rate/.test(text) &&
    /Conto (?:corrente|bancario)/.test(text)
  );
}
