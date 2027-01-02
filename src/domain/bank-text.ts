import { isoDate } from './dates';
import { normalizeDescription } from './rules';
import { parseEuro } from './money';

const capitalize = (text: string) =>
  text === text.toUpperCase()
    ? text
        .toLowerCase()
        .replace(/(^|[\s.(-])(\p{L})/gu, (_, before: string, letter: string) =>
          before.concat(letter.toUpperCase()),
        )
    : text;

/** Le forme usate da Intesa Sanpaolo nell'open banking e negli estratti. */
const FORMS: [RegExp, (name: string) => string][] = [
  [
    /^COMM\/SP ADUE COD\.? ?DISP\.?:? ?\d+ NOME:? (.+?)(?: MANDATO\b.*)?$/i,
    (name) => `Commissione addebito ${name}`,
  ],
  [
    /^PAGAMENTO ADUE COD\.? ?DISP\.?:? ?\d+ NOME:? (.+?)(?: MANDATO\b.*)?$/i,
    capitalize,
  ],
  [
    /^Addebito diretto disposto a favore di (.+?)(?: MANDATO\b.*)?$/i,
    capitalize,
  ],
  [
    /^PAGAM\. TRAMITE POS (?:Pagamento su POS )?(.+?) ?\d{2}\/\d{2}-\d{2}:\d{2}\b.*$/i,
    capitalize,
  ],
  [
    /^PAGAMENTO POS EFFETTUATO IL .+? MEDIANTE LA CARTA .+? PRESSO (.+)$/i,
    capitalize,
  ],
];

/**
 * Il nome dell'esercente o del creditore, senza codici e numeri di carta. Un
 * testo in una forma sconosciuta resta com'è.
 */
export function readableDescription(text: string): string {
  const source = normalizeDescription(text);
  for (const [pattern, name] of FORMS) {
    const found = pattern.exec(source)?.[1];
    if (!found) continue;
    // La banca ripete la città: «ROMA ROMA».
    const party = found.replace(/\b(\p{L}{3,})(?: \1)+$/iu, '$1');
    return /^paypal\b/i.test(party) ? name('PayPal') : name(party);
  }
  return source;
}

const PURCHASE = [
  /\bPAGAMENTO POS EFFETTUATO IL (\d{2})\/(\d{2})\/(\d{4}) ALLE ORE (\d{2})[:.]?(\d{2})\b/i,
  /\bPAGAM\. TRAMITE POS .*?(\d{2})\/(\d{2})()-(\d{2}):(\d{2})\b/i,
];
/** Oltre, la data nel testo non è credibile. */
const MAX_DELAY_DAYS = 45;

/**
 * Quando è stato fatto davvero un acquisto con la carta di debito. La banca lo
 * registra giorni dopo e scrive data e ora solo nel testo, a volte senza anno.
 */
export function purchaseOf(
  text: string,
  bankDate: string,
): { date: string; time: string } | undefined {
  const source = normalizeDescription(text);
  for (const pattern of PURCHASE) {
    const found = pattern.exec(source);
    if (!found) continue;
    const [, day, month, year, hours, minutes] = found;
    if (Number(hours) > 23 || Number(minutes) > 59) return undefined;
    const last = Number(bankDate.slice(0, 4));
    // Senza anno: quello della banca o, a gennaio, quello prima.
    for (const candidate of year ? [Number(year)] : [last, last - 1]) {
      const date = isoDate(candidate, Number(month), Number(day));
      const delay = date
        ? (Date.parse(bankDate) - Date.parse(date)) / 86_400_000
        : -1;
      if (date && delay >= 0 && delay <= MAX_DELAY_DAYS)
        return { date, time: `${hours}:${minutes}` };
    }
    return undefined;
  }
  return undefined;
}

const LOAN_CAPITAL = /quota capitale\s*:?\s*(?:€|eur\b)?\s*(\d[\d.,]*\d|\d)/i;
/**
 * La quota capitale scritta nella rata di un mutuo, in centesimi. Con i
 * separatori si legge come un importo («1.250,00»); le sole cifre sono già
 * centesimi, come le scrive Intesa Sanpaolo («25000» per 250,00 €).
 */
export function writtenCapital(notes: string): number | undefined {
  const written = LOAN_CAPITAL.exec(notes)?.[1];
  if (!written) return undefined;
  if (/^\d+$/.test(written)) return Number(written);
  // «1.250» è milleduecentocinquanta euro, non uno virgola venticinque.
  return parseEuro(
    /^\d{1,3}(\.\d{3})+$/.test(written) ? `${written},00` : written,
  );
}
