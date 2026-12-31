import type { ImportRow } from './model';

/**
 * L'identità di una riga importata. Gli estratti contengono righe identiche
 * legittime, quindi la chiave comprende il numero d'ordine: reimportare lo
 * stesso periodo ritrova le stesse chiavi e non crea doppioni.
 */
export function withImportKeys<
  T extends Pick<
    ImportRow,
    'accountId' | 'date' | 'time' | 'description' | 'amount'
  >,
>(rows: T[]): (T & { importKey: string })[] {
  const seen = new Map<string, number>();
  return rows.map((row) => {
    const identity = JSON.stringify([
      row.date,
      row.time ?? null,
      row.description,
      row.amount,
    ]);
    const scope = `${row.accountId}\n${identity}`;
    const occurrence = (seen.get(scope) ?? 0) + 1;
    seen.set(scope, occurrence);
    return { ...row, importKey: `${occurrence}:${identity}` };
  });
}
