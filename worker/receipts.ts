import {
  readReceipt,
  RECEIPT_FIELDS,
  type Receipt,
} from '../src/domain/receipts';
import type { Env } from './env';

/** Risponde solo con ciò che trova scritto, senza inventare un totale. */
const MODEL = '@cf/cloudflare/clairic';

/**
 * Legge la foto di uno scontrino. La foto resta in memoria per il tempo della
 * lettura: non va nel database né nei log. `undefined`: non si riesce a leggere
 * adesso.
 */
export async function scanReceipt(
  ai: NonNullable<Env['AI']>,
  image: string,
  today: string,
): Promise<Receipt | undefined> {
  try {
    const { answers } = (await ai.run(MODEL, {
      model: 'clairic',
      reference_date: today,
      images: [image],
      fields: RECEIPT_FIELDS,
    })) as { answers: Parameters<typeof readReceipt>[0] };
    return readReceipt(answers, today);
  } catch (cause) {
    console.error('Lettura dello scontrino:', (cause as Error).name);
    return undefined;
  }
}
