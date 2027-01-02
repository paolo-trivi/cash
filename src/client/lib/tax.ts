import { localDate } from '@domain/dates';
import { memberFor, guessTaxYear, readRates } from '@domain/tax-refunds';
import type { TaxSheet } from '@domain/tax-refunds';
import { readTaxForm } from '@domain/tax-form';
import type { Member, TaxReturnInput } from '@domain/model';
import { api } from '@/lib/api';
import { readPdf } from '@/lib/pdf';
import { shrink } from '@/lib/photo';

/** Un 730 letto e non ancora salvato. */
export interface TaxDraft extends TaxReturnInput {
  doubts: string[];
  verified: boolean;
}

const MAX_PHOTOS = 4;
const PHOTOS =
  'fotografa la pagina del Quadro E e quelle del prospetto 730-3, al massimo quattro foto.';
const isPdf = (file: File) =>
  file.type === 'application/pdf' || /\.pdf$/i.test(file.name);

async function readSheets(files: File[], canScan: boolean) {
  const pdf = files.find(isPdf);
  if (pdf) {
    if (files.length > 1) throw new Error('Carica un solo PDF per volta.');
    const pages = await readPdf(await pdf.arrayBuffer());
    const sheets = readTaxForm(pages);
    if (sheets.length) return sheets;
    throw new Error(
      `${
        pages.every((page) => !page.length)
          ? 'Questo PDF è una scansione e il testo non si legge.'
          : 'In questo PDF non trovo il Quadro E del modello 730.'
      } ${canScan ? `Se hai il foglio, ${PHOTOS}` : 'Aggiungi le rate a mano.'}`,
    );
  }
  if (!canScan)
    throw new Error('Carica il PDF del 730: qui le foto non si leggono.');
  if (files.length > MAX_PHOTOS) throw new Error(`Troppe foto: ${PHOTOS}`);
  const images = await Promise.all(files.map(shrink));
  const sheet = await api<TaxSheet>('POST', '/tax-returns/scan', { images });
  if (!sheet.rows.length && !sheet.summary[136])
    throw new Error(
      `Non trovo rate leggibili. Con più luce e il foglio intero, ${PHOTOS}`,
    );
  return [sheet];
}

/** Legge il 730 dal PDF, sul dispositivo, oppure dalle foto. */
export async function readTaxFiles(
  files: File[],
  { canScan, members, me }: { canScan: boolean; members: Member[]; me: string },
): Promise<TaxDraft[]> {
  const sheets = await readSheets(files, canScan);
  return sheets.map((sheet, index) => {
    const read = sheet.taxYear ?? guessTaxYear(sheet.rows);
    const taxYear = read ?? Number(localDate().slice(0, 4)) - 2;
    const { rates, doubts, verified } = readRates(sheet, taxYear);
    const member =
      memberFor(sheet.taxCode, members)?.id ?? (index === 0 ? me : '');
    return {
      memberId: member,
      year: taxYear + 1,
      refund: sheet.refund === null ? null : sheet.refund * 100,
      rates,
      doubts: read
        ? doubts
        : [
            'Non leggo l’anno del 730: controlla l’anno del rimborso e le rate.',
            ...doubts,
          ],
      verified: verified && read !== null,
    };
  });
}
