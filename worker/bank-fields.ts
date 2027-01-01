/**
 * Quali campi compila davvero ogni banca. Dai dati ricevuti escono solo i nomi
 * dei campi e dei conteggi: nessun importo, testo, nome o IBAN.
 */
type Part = 'account' | 'balances' | 'transactions' | 'history';

export interface FieldCount {
  field: string;
  filled: number;
  variants: number;
}

/** Un nome inatteso potrebbe essere un dato: non si conserva. */
const NAME = /^[a-z][a-z_]{0,39}$/i;

export function countFields(items: unknown[]): FieldCount[] {
  const fields = new Map<string, { filled: number; values: Set<string> }>();
  for (const item of items) {
    // Un campo vale una volta per voce, anche se contiene un elenco.
    const found = new Map<string, string[]>();
    const walk = (value: unknown, path: string) => {
      if (Array.isArray(value)) {
        if (path && !found.has(path)) found.set(path, []);
        for (const entry of value) walk(entry, path);
      } else if (value && typeof value === 'object') {
        for (const [name, entry] of Object.entries(value))
          walk(
            entry,
            [path, NAME.test(name) ? name : '(altro)']
              .filter(Boolean)
              .join('.'),
          );
      } else if (path) {
        const values = found.get(path) ?? [];
        const text = String(value ?? '').trim();
        if (text) values.push(text);
        found.set(path, values);
      }
    };
    walk(item, '');
    for (const [path, values] of found) {
      const count = fields.get(path) ?? { filled: 0, values: new Set() };
      if (values.length) {
        count.filled += 1;
        count.values.add(values.join('\n'));
      }
      fields.set(path, count);
    }
  }
  return [...fields].map(([field, { filled, values }]) => ({
    field,
    filled,
    variants: values.size,
  }));
}

/**
 * Segna i campi di una lettura al posto di quelli della precedente, o li somma
 * se è la pagina seguente dello stesso storico. È solo un'informazione: se non
 * riesce, la lettura della banca vale lo stesso.
 */
export async function recordFields(
  db: D1Database,
  bankAccountId: string,
  part: Part,
  items: unknown[],
  next = false,
): Promise<void> {
  if (!items.length) return;
  try {
    await db.batch([
      ...(next
        ? []
        : [
            db
              .prepare(
                'DELETE FROM bank_fields WHERE bank_account_id = ? AND part = ?',
              )
              .bind(bankAccountId, part),
          ]),
      db
        .prepare(
          `INSERT INTO bank_fields
              (bank_account_id, part, field, filled, variants)
            SELECT ?1, ?2, value ->> 'field', value ->> 'filled',
              value ->> 'variants' FROM json_each(?3) WHERE true
            ON CONFLICT DO UPDATE SET
              filled = filled + excluded.filled,
              variants = max(variants, excluded.variants),
              read_at = excluded.read_at`,
        )
        .bind(
          bankAccountId,
          part,
          JSON.stringify([
            { field: '', filled: items.length, variants: 0 },
            ...countFields(items),
          ]),
        ),
    ]);
  } catch {
    // Senza dettagli: l'errore potrebbe citare i dati.
    console.error('Campi della banca non annotati.');
  }
}

/**
 * Chi si è collegato prima di queste note non ha i campi della scheda del conto:
 * si leggono una volta, quando la persona è presente.
 */
export async function recordAccount(
  db: D1Database,
  bankAccountId: string,
  read: () => Promise<unknown>,
): Promise<void> {
  try {
    const known = await db
      .prepare(
        `SELECT 1 FROM bank_fields
          WHERE bank_account_id = ? AND part = 'account'`,
      )
      .bind(bankAccountId)
      .first();
    if (!known)
      await recordFields(db, bankAccountId, 'account', [await read()]);
  } catch {
    console.error('Scheda del conto non letta.');
  }
}
