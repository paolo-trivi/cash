import {
  readReceipt,
  RECEIPT_FIELDS,
  type Receipt,
} from '../src/domain/receipts';
import {
  readTaxPhotos,
  TAX_FIELDS,
  type TaxAnswers,
} from '../src/domain/tax-photo';
import type { TaxSheet } from '../src/domain/tax-refunds';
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

/** Legge le foto di un 730, una alla volta: nemmeno queste si conservano. */
export async function scanTaxForm(
  ai: NonNullable<Env['AI']>,
  images: string[],
): Promise<TaxSheet | undefined> {
  try {
    const photos = await Promise.all(
      images.map(
        (image) =>
          ai.run(MODEL, {
            model: 'clairic',
            images: [image],
            fields: TAX_FIELDS,
          }) as Promise<{ answers: TaxAnswers }>,
      ),
    );
    return readTaxPhotos(photos.map(({ answers }) => answers));
  } catch (cause) {
    console.error('Lettura del 730:', (cause as Error).name);
    return undefined;
  }
}
