import { shiftDays } from '../src/domain/dates';
import {
  detect,
  matchKeys,
  merchantKey,
  settle,
  type Payment,
} from '../src/domain/recurring';
import type { Recurring } from '../src/domain/model';

/** Poco più di un anno: basta per riconoscere anche una spesa annuale. */
const HISTORY_DAYS = 400;

/** L'importo senza la parte eccezionale, che non si ripete. */
export const usualAmount = (row: string) =>
  `(${row}.amount - iif(${row}.amount < 0, -1, 1)
    * min(ifnull(${row}.exceptional, 0), abs(${row}.amount)))`;

const PAYMENTS = `SELECT id, date, description,
    ${usualAmount('transactions')} AS amount,
    account_id AS accountId, category_id AS categoryId
  FROM transactions WHERE transfer_id IS NULL AND excluded = 0
    AND ${usualAmount('transactions')} <> 0
    AND recurring_id IS NULL AND date >= ?`;

type Row = Omit<Recurring, 'active' | 'variable'> & {
  active: number;
  variable: number;
  anchorDay: number;
  linked: number;
};

/**
 * Da eseguire dopo ogni arrivo di movimenti: collega i pagamenti alle scadenze,
 * poi propone le spese ripetute che non ne hanno ancora una. Non crea mai
 * movimenti.
 */
export async function updateRecurring(
  db: D1Database,
  today: string,
): Promise<void> {
  const since = shiftDays(today, -HISTORY_DAYS);
  const [items, payments] = (await db.batch([
    db.prepare(`SELECT id, description, amount, frequency,
        next_date AS nextDate, anchor_day AS anchorDay, active,
        match_text AS matchText, variable, last_date AS lastDate,
        EXISTS (SELECT 1 FROM transactions t WHERE t.recurring_id = recurring.id)
          AS linked
      FROM recurring ORDER BY next_date, id`),
    db.prepare(PAYMENTS).bind(since),
  ])) as unknown as [D1Result<Row>, D1Result<Payment>];

  const settled = settle(
    items.results.map((row) => ({
      ...row,
      active: Boolean(row.active),
      variable: Boolean(row.variable),
      linked: Boolean(row.linked),
    })),
    payments.results,
  );
  if (settled.length)
    await db.batch(
      settled.flatMap((item) => [
        db
          .prepare(
            `UPDATE transactions SET recurring_id = ?1
              WHERE recurring_id IS NULL
                AND id IN (SELECT value FROM json_each(?2))
                AND EXISTS (SELECT 1 FROM recurring
                  WHERE id = ?1 AND next_date = ?3)`,
          )
          .bind(item.id, JSON.stringify(item.payments), item.dueDate),
        db
          .prepare(
            `UPDATE recurring SET next_date = ?1, anchor_day = ?2, active = ?3,
                -- Finita da sola: non c'è più nulla da ricordare.
                remind_days = CASE WHEN active > ?3 THEN NULL
                  ELSE remind_days END,
                amount = CASE WHEN variable THEN ifnull((
                  SELECT CAST(round(avg(${usualAmount('transactions')}))
                    AS INTEGER) FROM transactions
                  WHERE recurring_id = ?4
                    AND ${usualAmount('transactions')} <> 0 AND date > (
                    SELECT date(max(date), '-1 year') FROM transactions
                    WHERE recurring_id = ?4)), amount) ELSE ?5 END
              WHERE id = ?4 AND next_date = ?6`,
          )
          .bind(
            item.nextDate,
            item.anchorDay,
            Number(item.active),
            item.id,
            item.amount,
            item.dueDate,
          ),
      ]),
    );

  // Anche una scadenza sospesa o registrata a mano copre il suo esercente.
  const known = items.results.flatMap((row) =>
    matchKeys(row.matchText ?? row.description),
  );
  const claimed = new Set(settled.flatMap((item) => item.payments));
  const found = detect(
    payments.results.filter((item) => !claimed.has(item.id)),
    known,
    today,
  );
  const json = JSON.stringify(found);
  await db.batch([
    db
      .prepare(
        `DELETE FROM recurring_suggestions WHERE dismissed = 0 AND merchant
          NOT IN (SELECT value ->> 'merchant' FROM json_each(?))`,
      )
      .bind(json),
    db
      .prepare(
        `INSERT INTO recurring_suggestions (merchant, description, amount,
            account_id, category_id, frequency, next_date, variable, payments)
          SELECT value ->> 'merchant', value ->> 'description',
            value ->> 'amount', value ->> 'accountId', value ->> 'categoryId',
            value ->> 'frequency', value ->> 'nextDate', value ->> 'variable',
            value ->> 'payments'
          FROM json_each(?) WHERE true
          ON CONFLICT (merchant) DO UPDATE SET
            description = excluded.description, amount = excluded.amount,
            account_id = excluded.account_id,
            category_id = excluded.category_id,
            frequency = excluded.frequency, next_date = excluded.next_date,
            variable = excluded.variable, payments = excluded.payments
            WHERE dismissed = 0`,
      )
      .bind(json),
  ]);
}

/** Trasforma una proposta in scadenza. */
export async function acceptSuggestion(
  db: D1Database,
  merchant: string,
): Promise<boolean> {
  const where =
    'FROM recurring_suggestions WHERE merchant = ?1 AND dismissed = 0';
  const [created] = await db.batch([
    db
      .prepare(
        `INSERT INTO recurring (id, description, amount, account_id,
            category_id, frequency, next_date, anchor_day, match_text, variable)
          SELECT ?2, description, amount, account_id, category_id, frequency,
            next_date, CAST(substr(next_date, 9) AS INTEGER), merchant, variable
          ${where}`,
      )
      .bind(merchant, crypto.randomUUID()),
    db.prepare(`DELETE ${where}`).bind(merchant),
  ]);
  return created!.meta.changes > 0;
}

export async function dismissSuggestion(
  db: D1Database,
  merchant: string,
): Promise<boolean> {
  const { meta } = await db
    .prepare(
      'UPDATE recurring_suggestions SET dismissed = 1 WHERE merchant = ?',
    )
    .bind(merchant)
    .run();
  return meta.changes > 0;
}

/** Elimina la scadenza e ricorda di non riproporla. */
export async function deleteRecurring(
  db: D1Database,
  id: string,
): Promise<boolean> {
  const row = await db
    .prepare(
      `SELECT description, match_text AS matchText FROM recurring WHERE id = ?`,
    )
    .bind(id)
    .first<{ description: string; matchText: string | null }>();
  if (!row) return false;
  const { results } = await db
    .prepare(
      'SELECT DISTINCT description FROM transactions WHERE recurring_id = ?',
    )
    .bind(id)
    .all<{ description: string }>();
  const merchants = new Set([
    ...matchKeys(row.matchText),
    ...results.map((item) => merchantKey(item.description)),
  ]);
  await db.batch([
    db
      .prepare(
        `INSERT INTO recurring_suggestions (merchant, description, amount,
            account_id, frequency, next_date, payments, dismissed)
          SELECT value, r.description, -abs(r.amount), r.account_id, r.frequency,
            r.next_date, 0, 1
          FROM json_each(?1), recurring r WHERE r.id = ?2
          ON CONFLICT (merchant) DO UPDATE SET dismissed = 1`,
      )
      .bind(JSON.stringify([...merchants]), id),
    db.prepare('DELETE FROM recurring WHERE id = ?').bind(id),
  ]);
  return true;
}
