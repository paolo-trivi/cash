import { readTransactions, matchRows, romeDate, SOURCE } from './automation';
import { bankRows, claimStatements, insertStatements } from './automation';
import { matchReceipts } from './automation';
import { BankError, enableBanking, type Presence } from './enable-banking';
import type { BankTransaction } from './enable-banking';
import { recordFields } from './bank-fields';
import { keysFor } from './bank-keys';
import type { Env } from './env';
import { keepCardBalances, settleHistory } from './family-money';
import { updateRecurring } from './recurring';
import type { HistoryStep } from '../src/domain/model';

/** Il nome del periodo coperto, distinto da quello delle letture quotidiane. */
export const HISTORY_SOURCE = 'Storico della banca';
/** Le banche danno tutto per circa un'ora: qualche minuto di margine. */
const WINDOW_MS = 55 * 60_000;
/** Pagine per richiesta: una lettura lunga si divide in più passi brevi. */
const STEP_PAGES = 4;
const MAX_PAGES = 1000;
const PART = 200;

export const historyUntil = () =>
  new Date(Date.now() + WINDOW_MS).toISOString();

/**
 * Lo storico da leggere ora, o già letto e da unire. Prima serve la lettura
 * normale, che fissa il saldo. `b` è il conto, `l` l'accesso.
 */
export const HISTORY_PENDING = `(b.history_from IS NULL AND b.uid IS NOT NULL
  AND b.account_id IS NOT NULL AND b.synced_to IS NOT NULL
  AND (l.history_until > strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
    OR (b.history_page > 0 AND b.history_key IS NULL)))`;

/** Butta le pagine lette finora: si ricomincia dalla prima. */
export const forgetPages = (db: D1Database, where: string, value: string) => [
  db
    .prepare(
      `DELETE FROM bank_history_pages WHERE bank_account_id IN (
        SELECT id FROM bank_login_accounts WHERE ${where} = ?)`,
    )
    .bind(value),
  db
    .prepare(
      `UPDATE bank_login_accounts SET history_page = 0, history_key = NULL
        WHERE ${where} = ?`,
    )
    .bind(value),
];

interface Target {
  id: string;
  accountId: string;
  uid: string;
  syncedTo: string;
  page: number;
  key: string | null;
  ownApp: number;
}

/** Solo ciò che serve: una pagina della banca può essere molto più grande. */
const slim = (item: BankTransaction): BankTransaction => ({
  entry_reference: item.entry_reference,
  transaction_amount: item.transaction_amount,
  credit_debit_indicator: item.credit_debit_indicator,
  status: item.status,
  booking_date: item.booking_date,
  value_date: item.value_date,
  transaction_date: item.transaction_date,
  creditor: { name: item.creditor?.name },
  debtor: { name: item.debtor?.name },
  creditor_account: { iban: item.creditor_account?.iban },
  debtor_account: { iban: item.debtor_account?.iban },
  bank_transaction_code: {
    description: item.bank_transaction_code?.description,
  },
  remittance_information: item.remittance_information,
});

/**
 * Un passo del recupero dello storico di chi è davanti allo schermo. Ogni passo
 * si salva, quindi si riprende da dove si era arrivati.
 */
export async function historyStep(
  env: Env,
  memberId: string,
  presence: Presence,
): Promise<HistoryStep> {
  const db = env.DB;
  const target = await db
    .prepare(
      `SELECT b.id, b.account_id AS accountId, b.uid, b.synced_to AS syncedTo,
          b.history_page AS page, b.history_key AS key, l.own_app AS ownApp
        FROM bank_login_accounts b JOIN bank_logins l ON l.id = b.login_id
        WHERE l.member_id = ? AND ${HISTORY_PENDING} ORDER BY b.id LIMIT 1`,
    )
    .bind(memberId)
    .first<Target>();
  if (!target) return { done: true };
  if (target.page && !target.key)
    return { done: false, read: await merge(db, target, memberId) };

  const bank = await enableBanking(
    await keysFor(env, memberId, Boolean(target.ownApp)),
    presence,
  );
  let { page, key } = target;
  try {
    for (let count = 0; count < STEP_PAGES; count += 1) {
      if (page >= MAX_PAGES)
        throw new BankError('Lo storico della banca non finisce mai.', 'PAGES');
      const data = await bank.history(target.uid, key);
      const rows = data.transactions
        .filter((item) => item.status === 'BOOK')
        .map(slim);
      const next = data.continuation_key || null;
      const parts = Array.from(
        { length: Math.ceil(rows.length / PART) },
        (_, part) =>
          db
            .prepare(
              `INSERT INTO bank_history_pages (bank_account_id, page, part, rows)
                SELECT ?1, ?2, ?3, ?4 WHERE EXISTS (
                  SELECT 1 FROM bank_login_accounts
                    WHERE id = ?1 AND history_page = ?2 AND history_key IS ?5)
                ON CONFLICT DO NOTHING`,
            )
            .bind(
              target.id,
              page,
              part,
              JSON.stringify(rows.slice(part * PART, (part + 1) * PART)),
              key,
            ),
      );
      const results = await db.batch([
        ...parts,
        // Se intanto un'altra scheda è andata avanti, vale la sua lettura.
        db
          .prepare(
            `UPDATE bank_login_accounts SET history_page = ?1, history_key = ?2
              WHERE id = ?3 AND history_page = ?4 AND history_key IS ?5`,
          )
          .bind(page + 1, next, target.id, page, key),
      ]);
      if (!results.at(-1)!.meta.changes) break;
      await recordFields(db, target.id, 'history', data.transactions, page > 0);
      if (!next) break;
      page += 1;
      key = next;
    }
  } catch (cause) {
    // Una chiave rifiutata non torna valida: si riparte dalla prima pagina.
    if (
      cause instanceof BankError &&
      cause.code &&
      !/RATE_LIMIT/.test(cause.code)
    )
      await db.batch(forgetPages(db, 'id', target.id));
    throw cause;
  }
  return { done: false };
}

/**
 * Unisce lo storico ai movimenti già in Cash. I saldi non cambiano: ciò che è
 * più vecchio della prima lettura era già compreso nel saldo di partenza.
 */
async function merge(
  db: D1Database,
  target: Target,
  memberId: string,
): Promise<HistoryStep['read']> {
  const { id, accountId } = target;
  const [pages, covered] = (await db.batch([
    db
      .prepare(
        `SELECT rows FROM bank_history_pages WHERE bank_account_id = ?
          ORDER BY page, part`,
      )
      .bind(id),
    db
      .prepare(
        `SELECT date_from AS start, date_to AS end, file_name AS source
          FROM account_imports WHERE account_id = ?`,
      )
      .bind(accountId),
  ])) as unknown as [
    D1Result<{ rows: string }>,
    D1Result<{ start: string; end: string; source: string }>,
  ];
  const fetched = readTransactions(
    pages.results.flatMap(({ rows }) => JSON.parse(rows) as BankTransaction[]),
  );
  // Da qui in poi i movimenti arrivano con la lettura di ogni giorno.
  const recent =
    covered.results
      .filter((item) => item.source === SOURCE)
      .map((item) => item.start)
      .sort()[0] ?? target.syncedTo;
  const files = covered.results.filter(
    (item) => item.source !== SOURCE && item.source !== HISTORY_SOURCE,
  );
  const from = [recent, ...fetched.map((row) => row.bankDate)].sort()[0]!;
  const { fresh, claimed } = await matchRows(db, accountId, fetched, from);
  const added = await bankRows(
    db,
    accountId,
    fresh.filter(
      ({ date, bankDate }) =>
        bankDate < recent &&
        // Un estratto importato è già completo: una riga che non si abbina è
        // una sua riga scritta in un altro modo, non un movimento nuovo.
        !files.some((file) => date >= file.start && date <= file.end),
    ),
  );
  const inserts = insertStatements(db, added, memberId);
  const claims = claimStatements(db, claimed);
  const open = `FROM bank_login_accounts WHERE id = ? AND history_from IS NULL`;
  const results = await db.batch([
    ...claims,
    ...inserts,
    db
      .prepare(
        `UPDATE accounts SET opening_balance = opening_balance - (
            SELECT ifnull(sum(amount), 0) FROM transactions
              WHERE id IN (SELECT value FROM json_each(?)))
          WHERE id = ?`,
      )
      .bind(JSON.stringify(added.map((row) => row.id)), accountId),
    keepCardBalances(db, id),
    db
      .prepare(
        `INSERT INTO account_imports
          (id, account_id, date_from, date_to, file_name, added, created_by)
          SELECT ?, ?, ?, ?, ?, ?, ? ${open}`,
      )
      .bind(
        crypto.randomUUID(),
        accountId,
        from,
        recent,
        HISTORY_SOURCE,
        added.length,
        memberId,
        id,
      ),
    db
      .prepare(
        `UPDATE bank_login_accounts SET history_from = ?, history_added = ?
          WHERE id = ? AND history_from IS NULL`,
      )
      .bind(from, added.length, id),
    ...forgetPages(db, 'id', id),
  ]);
  const count = results
    .slice(claims.length, claims.length + inserts.length)
    .reduce((sum, result) => sum + result.meta.changes, 0);
  await settleHistory(db);
  await matchReceipts(db);
  await updateRecurring(db, romeDate());
  return { accountId, from, added: count };
}
