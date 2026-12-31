import { normalizeDescription } from './rules';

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
    // La banca ripete la città: «CAMPOBASSO CAMPOBASSO».
    const party = found.replace(/\b(\p{L}{3,})(?: \1)+$/iu, '$1');
    return /^paypal\b/i.test(party) ? name('PayPal') : name(party);
  }
  return source;
}
