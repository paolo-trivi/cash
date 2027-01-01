import { categorizer, type Categorized } from '../src/domain/categorize';
import { shiftDays } from '../src/domain/dates';
import type { Automation, Member, Rule } from '../src/domain/model';
import { centsFromNumber } from '../src/domain/money';
import { reconcile } from '../src/domain/reconcile';
import { readableDescription } from '../src/domain/bank-text';
import { normalizeDescription } from '../src/domain/rules';
import {
  BankError,
  bankReady,
  enableBanking,
  type BankTransaction,
  type EnableBanking,
} from './enable-banking';
import type { Env } from './env';
import { updateRecurring } from './recurring';

const SOURCE = 'Open banking';
/** Oltre i 90 giorni molte banche chiedono una nuova conferma. */
const MAX_HISTORY_DAYS = 89;
/** Ogni lettura riprende da due settimane prima: alcune operazioni arrivano tardi. */
const OVERLAP_DAYS = 14;

const CARD_SETTLEMENT = /addebito saldo e\/?\s?c carta di credito/i;
const LOAN_PAYMENT = /finanziamento rateale|rata mutuo/i;
const LOAN_CAPITAL = /quota capitale\s*:?\s*(\d+(?:,\d{2})?)/i;

export const romeDate = (now = new Date()) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Rome' }).format(now);
const message = (cause: unknown) =>
  cause instanceof BankError
    ? cause.message
    : 'Aggiornamento non riuscito. Cash riprova domani.';

interface BankRow {
  id: string;
  ref: string;
  date: string;
  description: string;
  notes: string;
  amount: number;
  categoryId: string | null;
  transferId: string | null;
}

/** Solo movimenti contabilizzati in euro: quelli in attesa possono cambiare. */
export function readTransactions(
  list: BankTransaction[],
): Omit<BankRow, 'id' | 'categoryId' | 'transferId'>[] {
  const seen = new Map<string, number>();
  const refs = new Set<string>();
  return list.flatMap((item) => {
    const date = item.transaction_date ?? item.booking_date ?? item.value_date;
    const cents = centsFromNumber(Number(item.transaction_amount.amount));
    if (
      item.status !== 'BOOK' ||
      item.transaction_amount.currency !== 'EUR' ||
      !date ||
      !cents
    )
      return [];
    const amount =
      item.credit_debit_indicator === 'DBIT'
        ? -Math.abs(cents)
        : Math.abs(cents);
    const details = normalizeDescription(
      (item.remittance_information ?? []).join(' '),
    );
    const party = normalizeDescription(
      (amount < 0 ? item.creditor?.name : item.debtor?.name) ?? '',
    );
    const text =
      party && !details.toLowerCase().includes(party.toLowerCase())
        ? normalizeDescription(`${party} ${details}`)
        : details ||
          normalizeDescription(item.bank_transaction_code?.description ?? '') ||
          'Movimento bancario';
    let ref = item.entry_reference?.trim();
    if (!ref) {
      // Senza identificativo della banca conta il contenuto, con il numero
      // d'ordine per le righe identiche.
      const identity = JSON.stringify([date, amount, text]);
      const count = (seen.get(identity) ?? 0) + 1;
      seen.set(identity, count);
      ref = `${count}:${identity}`;
    }
    if (refs.has(ref)) return [];
    refs.add(ref);
    return [
      {
        ref,
        date,
        amount,
        description: readableDescription(text).slice(0, 120).trim(),
        notes: text.slice(0, 1000),
      },
    ];
  });
}

export async function loadCategorizer(db: D1Database) {
  const [rules, history] = (await db.batch([
    db.prepare(
      'SELECT match_text AS matchText, category_id AS categoryId FROM category_rules',
    ),
    db.prepare(`SELECT description, import_key AS importKey,
        category_id AS categoryId FROM transactions
      WHERE category_id IS NOT NULL AND transfer_id IS NULL
      ORDER BY date DESC LIMIT 5000`),
  ])) as unknown as [D1Result<Rule>, D1Result<Categorized>];
  return categorizer(rules.results, history.results);
}

/** Il conto di quel tipo, se ce n'è uno solo: altrimenti non si indovina. */
async function onlyAccount(db: D1Database, kind: 'card' | 'loan') {
  const { results } = await db
    .prepare('SELECT id FROM accounts WHERE kind = ? AND archived = 0 LIMIT 2')
    .bind(kind)
    .all<{ id: string }>();
  return results.length === 1 ? results[0]!.id : undefined;
}

/** La quota capitale scritta dalla banca o, se manca, stimata dalle ultime due. */
async function loanCapital(
  db: D1Database,
  loanId: string,
  row: { notes: string; amount: number },
): Promise<number | undefined> {
  const written = LOAN_CAPITAL.exec(row.notes)?.[1];
  let capital = written ? Number(written.replace(',', '')) : 0;
  if (!capital) {
    const { results } = await db
      .prepare(
        `SELECT amount FROM transactions WHERE account_id = ? AND amount > 0
          ORDER BY date DESC LIMIT 2`,
      )
      .bind(loanId)
      .all<{ amount: number }>();
    if (results.length === 2)
      capital = 2 * results[0]!.amount - results[1]!.amount;
  }
  return capital > 0 && capital <= -row.amount ? capital : undefined;
}

interface Target {
  /** Conto di Cash. */
  accountId: string;
  bankAccountId: string;
  uid: string;
  syncedTo: string | null;
  createdBy: string;
}

async function syncAccount(
  db: D1Database,
  bank: EnableBanking,
  target: Target,
  today: string,
): Promise<number> {
  const { accountId, createdBy } = target;
  const last = await db
    .prepare(
      `SELECT max(date) AS date FROM transactions
        WHERE account_id = ? AND (import_key IS NOT NULL OR bank_ref IS NOT NULL)`,
    )
    .bind(accountId)
    .first<{ date: string | null }>();
  const oldest = shiftDays(today, -MAX_HISTORY_DAYS);
  const known = target.syncedTo ?? last?.date;
  const resumed = known ? shiftDays(known, -OVERLAP_DAYS) : oldest;
  const from = resumed > oldest ? resumed : oldest;
  const fetched = readTransactions(await bank.transactions(target.uid, from));
  const balance = await bank.balance(target.uid);

  const refs = JSON.stringify(fetched.map((row) => row.ref));
  const dates = fetched.map((row) => row.date).sort();
  const [present, nearby] = (await db.batch([
    db
      .prepare(
        `SELECT bank_ref AS ref FROM transactions WHERE account_id = ?1
          AND bank_ref IN (SELECT value FROM json_each(?2))`,
      )
      .bind(accountId, refs),
    db
      .prepare(
        // Il lato carta di un addebito mensile aspetta il suo movimento vero.
        `SELECT id, date, amount, description || ' ' || notes AS text
          FROM transactions WHERE account_id = ?
          AND (bank_ref IS NULL OR bank_ref LIKE 'carta:%')
          AND date BETWEEN ? AND ?`,
      )
      .bind(
        accountId,
        shiftDays(dates[0] ?? today, -6),
        shiftDays(dates.at(-1) ?? today, 6),
      ),
  ])) as unknown as [
    D1Result<{ ref: string }>,
    D1Result<{ id: string; date: string; amount: number; text: string }>,
  ];
  const already = new Set(present.results.map((item) => item.ref));
  const rows = fetched.filter((row) => !already.has(row.ref));
  const matches = reconcile(
    rows.map((row) => ({ ...row, text: row.notes })),
    nearby.results,
  );

  const claimed = rows.flatMap((row, index) => {
    const match = matches[index];
    return match === undefined
      ? []
      : [{ id: nearby.results[match]!.id, ref: row.ref }];
  });
  const fresh = rows.filter((_, index) => matches[index] === undefined);
  const categories = fresh.length ? await loadCategorizer(db) : undefined;
  const cardId = await onlyAccount(db, 'card');
  const loanId = await onlyAccount(db, 'loan');

  const inserts: Record<string, unknown>[] = [];
  for (const row of fresh) {
    const settlement =
      row.amount < 0 &&
      cardId &&
      cardId !== accountId &&
      CARD_SETTLEMENT.test(row.notes);
    const transferId = settlement ? crypto.randomUUID() : null;
    inserts.push({
      ...row,
      id: crypto.randomUUID(),
      accountId,
      categoryId: settlement
        ? null
        : (categories!.bank(row.notes) ?? categories!.bank(row.description)),
      transferId,
      excluded: 0,
    });
    if (settlement)
      inserts.push({
        ...row,
        id: crypto.randomUUID(),
        accountId: cardId,
        ref: `carta:${row.ref}`,
        amount: -row.amount,
        notes: '',
        categoryId: null,
        transferId,
        excluded: 0,
      });
    if (row.amount < 0 && loanId && LOAN_PAYMENT.test(row.notes)) {
      const capital = await loanCapital(db, loanId, row);
      if (capital)
        inserts.push({
          id: crypto.randomUUID(),
          accountId: loanId,
          ref: `rata:${row.ref}`,
          date: row.date,
          description: 'Quota capitale rata mutuo',
          notes: 'La rata intera è tra le uscite del conto',
          amount: capital,
          categoryId: null,
          transferId: null,
          excluded: 1,
        });
    }
  }

  const results = await db.batch([
    db
      .prepare(
        `UPDATE transactions SET bank_ref = (
            SELECT value ->> 'ref' FROM json_each(?1)
            WHERE value ->> 'id' = transactions.id)
          WHERE id IN (SELECT value ->> 'id' FROM json_each(?1))
            AND (bank_ref IS NULL OR bank_ref LIKE 'carta:%')`,
      )
      .bind(JSON.stringify(claimed)),
    db
      .prepare(
        `INSERT INTO transactions (id, date, description, amount, account_id,
            category_id, notes, excluded, transfer_id, bank_ref, created_by)
          SELECT value ->> 'id', value ->> 'date', value ->> 'description',
            value ->> 'amount', value ->> 'accountId', value ->> 'categoryId',
            value ->> 'notes', value ->> 'excluded', value ->> 'transferId',
            value ->> 'ref', ?2
          FROM json_each(?1) WHERE true ON CONFLICT DO NOTHING`,
      )
      .bind(JSON.stringify(inserts), createdBy),
    db
      .prepare(
        `UPDATE bank_accounts SET synced_to = ?, balance = ?, balance_date = ?
          WHERE id = ?`,
      )
      .bind(
        today,
        balance
          ? (centsFromNumber(Number(balance.balance_amount.amount)) ?? null)
          : null,
        balance ? (balance.reference_date ?? today) : null,
        target.bankAccountId,
      ),
  ]);
  await recordCoverage(db, target, from, today, fresh.length);
  return results[1]!.meta.changes;
}

/** Allunga il periodo coperto, se la lettura non ha lasciato giorni scoperti. */
async function recordCoverage(
  db: D1Database,
  target: Target,
  from: string,
  to: string,
  added: number,
) {
  const { meta } = await db
    .prepare(
      `UPDATE account_imports SET date_to = max(date_to, ?1),
          added = added + ?2, created_at = datetime('now')
        WHERE id = (SELECT id FROM account_imports
          WHERE account_id = ?3 AND file_name = ?4 AND date_to >= ?5
          ORDER BY date_to DESC LIMIT 1)`,
    )
    .bind(to, added, target.accountId, SOURCE, shiftDays(from, -1))
    .run();
  if (!meta.changes)
    await db
      .prepare(
        `INSERT INTO account_imports
          (id, account_id, date_from, date_to, file_name, added, created_by)
          VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        crypto.randomUUID(),
        target.accountId,
        from,
        to,
        SOURCE,
        added,
        target.createdBy,
      )
      .run();
}

/** Legge i nuovi movimenti di tutte le banche; un errore non ferma le altre. */
export async function syncBanks(env: Env): Promise<{
  added: number;
  errors: string[];
}> {
  const db = env.DB;
  const today = romeDate();
  const { results: connections } = await db
    .prepare(
      `SELECT id, bank, valid_until AS validUntil, created_by AS createdBy
        FROM bank_connections`,
    )
    .all<{ id: string; bank: string; validUntil: string; createdBy: string }>();
  let added = 0;
  const errors: string[] = [];
  for (const connection of connections) {
    let error: string | null = null;
    try {
      if (connection.validUntil <= new Date().toISOString())
        throw new BankError(
          'L’autorizzazione della banca è scaduta: rinnovala.',
        );
      const { results: accounts } = await db
        .prepare(
          `SELECT id AS bankAccountId, uid, account_id AS accountId,
              synced_to AS syncedTo FROM bank_accounts
            WHERE connection_id = ? AND uid IS NOT NULL
              AND account_id IS NOT NULL`,
        )
        .bind(connection.id)
        .all<Omit<Target, 'createdBy'>>();
      if (accounts.length) {
        const bank = await enableBanking(env);
        for (const account of accounts)
          added += await syncAccount(
            db,
            bank,
            { ...account, createdBy: connection.createdBy },
            today,
          );
      }
    } catch (cause) {
      if (!(cause instanceof BankError)) console.error(cause);
      error = message(cause);
      errors.push(`${connection.bank}: ${error}`);
    }
    await db
      .prepare(
        `UPDATE bank_connections SET last_error = ?1,
          last_sync_at = CASE WHEN ?1 IS NULL THEN datetime('now') ELSE last_sync_at END
          WHERE id = ?2`,
      )
      .bind(error, connection.id)
      .run();
  }
  await matchReceipts(db);
  await updateRecurring(db, today);
  return { added, errors };
}

/**
 * Dà nome e categoria agli addebiti PayPal ancora generici. PayPal addebita da
 * uno a pochi giorni dopo l'acquisto; un'autorizzazione può aspettare la
 * spedizione.
 */
export async function matchReceipts(db: D1Database): Promise<number> {
  const [open, debits] = (await db.batch([
    db.prepare(`SELECT id, date, merchant, amount, notes FROM paypal_receipts
      WHERE transaction_id IS NULL ORDER BY date, id`),
    db.prepare(`SELECT t.id, t.date, t.amount, t.notes FROM transactions t
      WHERE t.amount < 0 AND t.transfer_id IS NULL
        AND (t.import_key IS NOT NULL OR t.bank_ref IS NOT NULL)
        AND t.description || ' ' || t.notes LIKE '%paypal%'
        AND t.description NOT LIKE '%(PayPal)'
        AND NOT EXISTS (
          SELECT 1 FROM paypal_receipts r WHERE r.transaction_id = t.id)
      ORDER BY t.date`),
  ])) as unknown as [
    D1Result<{
      id: string;
      date: string;
      merchant: string;
      amount: number;
      notes: string;
    }>,
    D1Result<{ id: string; date: string; amount: number; notes: string }>,
  ];
  if (!open.results.length || !debits.results.length) return 0;
  const categories = await loadCategorizer(db);
  const free = [...debits.results];
  const updates: D1PreparedStatement[] = [];
  for (const receipt of open.results) {
    const index = free.findIndex(
      (item) =>
        item.amount === -receipt.amount &&
        item.date >= shiftDays(receipt.date, -1) &&
        item.date <= shiftDays(receipt.date, 12),
    );
    if (index < 0) continue;
    const [debit] = free.splice(index, 1);
    updates.push(
      db
        .prepare(
          `UPDATE transactions SET description = ?1, notes = ?2,
              category_id = coalesce(category_id, ?3),
              updated_at = datetime('now') WHERE id = ?4`,
        )
        .bind(
          `${receipt.merchant} (PayPal)`,
          [receipt.notes, debit!.notes]
            .filter(Boolean)
            .join('. ')
            .slice(0, 1000),
          categories.paypal(receipt.merchant),
          debit!.id,
        ),
      db
        .prepare('UPDATE paypal_receipts SET transaction_id = ? WHERE id = ?')
        .bind(debit!.id, receipt.id),
    );
  }
  if (updates.length) await db.batch(updates);
  return updates.length / 2;
}

/** Prezzo di un BTP in percentuale del nominale, dal MOT di Borsa Italiana. */
async function btpPrice(isin: string): Promise<number | undefined> {
  const response = await fetch(
    `https://www.borsaitaliana.it/borsa/obbligazioni/mot/btp/scheda/${isin}.html?lang=it`,
    {
      headers: { 'User-Agent': 'Mozilla/5.0 (compatible; Cash)' },
      signal: AbortSignal.timeout(20_000),
    },
  );
  if (!response.ok) return undefined;
  const html = await response.text();
  if (!html.includes(isin)) return undefined;
  const text = /-formatPrice">\s*<strong>\s*(\d{1,3}(?:,\d{1,6})?)\s*</.exec(
    html,
  )?.[1];
  const price = Number(text?.replace(',', '.'));
  return price > 0 ? price : undefined;
}

/** Porta il saldo dei titoli al valore di mercato. Se fallisce resta l'ultimo. */
export async function updateQuotes(db: D1Database): Promise<void> {
  const { results } = await db
    .prepare(
      `SELECT id, isin, nominal FROM accounts WHERE kind = 'investment'
        AND archived = 0 AND isin IS NOT NULL AND nominal IS NOT NULL`,
    )
    .all<{ id: string; isin: string; nominal: number }>();
  for (const account of results) {
    const price = await btpPrice(account.isin).catch(() => undefined);
    if (!price) {
      console.error('Quotazione non disponibile', account.isin);
      continue;
    }
    await db
      .prepare(
        `UPDATE accounts SET opening_balance = ?1 - (
            SELECT ifnull(sum(amount), 0) FROM transactions
            WHERE account_id = accounts.id), quoted_at = datetime('now')
          WHERE id = ?2`,
      )
      .bind(Math.round((account.nominal * price) / 100), account.id)
      .run();
  }
}

/** Il lavoro di ogni mattina. */
export async function runDaily(env: Env): Promise<void> {
  const results = await Promise.allSettled([
    syncBanks(env),
    updateQuotes(env.DB),
  ]);
  for (const result of results)
    if (result.status === 'rejected') console.error(result.reason);
}

const REDIRECT_PATH = '/api/bank/callback';

/** Avvia il consenso: restituisce la pagina su cui autorizzare la banca. */
export async function startConnection(
  env: Env,
  origin: string,
  me: Member,
  account: { id: string; bank: string },
): Promise<string> {
  const bank = await enableBanking(env);
  const aspsp = await bank.bank(account.bank);
  const seconds = Math.min(
    aspsp.maximum_consent_validity || 90 * 86_400,
    180 * 86_400,
  );
  // Un minuto di margine: la banca rifiuta una durata oltre il massimo.
  const validUntil = new Date(Date.now() + (seconds - 60) * 1000).toISOString();
  const state = crypto.randomUUID();
  const { url } = await bank.authorize({
    aspsp,
    validUntil,
    state,
    redirectUrl: origin + REDIRECT_PATH,
  });
  if (!url.startsWith('https://'))
    throw new BankError('Enable Banking ha risposto con un indirizzo errato.');
  await env.DB.batch([
    env.DB.prepare(
      "DELETE FROM bank_authorizations WHERE created_at < datetime('now', '-1 day')",
    ),
    env.DB.prepare(
      `INSERT INTO bank_authorizations
        (state, bank, account_id, valid_until, created_by) VALUES (?, ?, ?, ?, ?)`,
    ).bind(state, account.bank, account.id, validUntil, me.id),
  ]);
  return url;
}

/** Il ritorno dalla banca: `state` lega la risposta a chi l'ha chiesta. */
export async function finishConnection(
  env: Env,
  me: Member,
  state: string,
  code: string,
): Promise<void> {
  const db = env.DB;
  const request = await db
    .prepare(
      `DELETE FROM bank_authorizations WHERE state = ? AND created_by = ?
        AND created_at > datetime('now', '-1 hour')
        RETURNING bank, account_id AS accountId, valid_until AS validUntil`,
    )
    .bind(state, me.id)
    .first<{ bank: string; accountId: string; validUntil: string }>();
  if (!request)
    throw new BankError('Autorizzazione scaduta o già usata: ripeti da capo.');
  const session = await (await enableBanking(env)).session(code);
  if (!session.accounts.length)
    throw new BankError(
      'Nessun conto ricevuto: collega il conto anche all’app su Enable Banking con «Activate by linking accounts».',
    );
  await db
    .prepare(
      `INSERT INTO bank_connections
          (id, bank, session_id, valid_until, created_by) VALUES (?, ?, ?, ?, ?)
        ON CONFLICT (bank) DO UPDATE SET session_id = excluded.session_id,
          valid_until = excluded.valid_until, created_by = excluded.created_by,
          last_error = NULL`,
    )
    .bind(
      crypto.randomUUID(),
      request.bank,
      session.session_id,
      session.access?.valid_until ?? request.validUntil,
      me.id,
    )
    .run();
  const { id } = (await db
    .prepare('SELECT id FROM bank_connections WHERE bank = ?')
    .bind(request.bank)
    .first<{ id: string }>())!;
  await db.batch([
    db
      .prepare('UPDATE bank_accounts SET uid = NULL WHERE connection_id = ?')
      .bind(id),
    ...session.accounts.map((account) =>
      db
        .prepare(
          `INSERT INTO bank_accounts (id, connection_id, uid, name, kind)
            VALUES (?, ?, ?, ?, ?)
            ON CONFLICT (id) DO UPDATE SET connection_id = excluded.connection_id,
              uid = excluded.uid, name = excluded.name, kind = excluded.kind`,
        )
        .bind(
          account.identification_hash,
          id,
          account.uid ?? null,
          (account.product || account.details || account.name || 'Conto').slice(
            0,
            80,
          ),
          account.cash_account_type ?? '',
        ),
    ),
  ]);
  // Con un solo conto corrente l'abbinamento è certo; gli altri li sceglie
  // l'utente.
  const current = session.accounts.filter(
    (item) => item.uid && item.cash_account_type !== 'CARD',
  );
  if (current.length === 1)
    await db
      .prepare(
        `UPDATE bank_accounts SET account_id = ?1 WHERE id = ?2
          AND account_id IS NULL
          AND NOT EXISTS (SELECT 1 FROM bank_accounts WHERE account_id = ?1)`,
      )
      .bind(request.accountId, current[0]!.identification_hash)
      .run();
}

export async function disconnect(env: Env, bank: string): Promise<boolean> {
  const row = await env.DB.prepare(
    'SELECT session_id AS session FROM bank_connections WHERE bank = ?',
  )
    .bind(bank)
    .first<{ session: string }>();
  if (!row) return false;
  try {
    await (await enableBanking(env)).closeSession(row.session);
  } catch (cause) {
    // Una sessione già chiusa non deve impedire di scollegare la banca.
    console.warn('Sessione non chiusa:', message(cause));
  }
  await env.DB.prepare('DELETE FROM bank_connections WHERE bank = ?')
    .bind(bank)
    .run();
  return true;
}

export async function automationState(env: Env): Promise<Automation> {
  const db = env.DB;
  const [connections, accounts, confirmation, receipt] = (await db.batch([
    db.prepare(`SELECT bank, valid_until AS validUntil,
        last_sync_at AS lastSyncAt, last_error AS lastError
      FROM bank_connections ORDER BY bank`),
    db.prepare(`SELECT b.id, c.bank, b.name, b.kind, b.account_id AS accountId,
        b.uid IS NOT NULL AS available, b.balance, b.balance_date AS balanceDate
      FROM bank_accounts b JOIN bank_connections c ON c.id = b.connection_id
      ORDER BY c.bank, b.name`),
    db.prepare(
      "SELECT value FROM settings WHERE key = 'forwarding_confirmation'",
    ),
    db.prepare('SELECT max(created_at) AS at FROM paypal_receipts'),
  ])) as unknown as [
    D1Result<Automation['connections'][number]>,
    D1Result<Automation['bankAccounts'][number]>,
    D1Result<{ value: string }>,
    D1Result<{ at: string | null }>,
  ];
  return {
    bankReady: bankReady(env),
    connections: connections.results,
    bankAccounts: accounts.results.map((row) => ({
      ...row,
      available: Boolean(row.available),
    })),
    receiptsAddress: env.PAYPAL_INBOX?.trim() || null,
    forwardingConfirmation: confirmation.results[0]?.value ?? null,
    lastReceiptAt: receipt.results[0]?.at ?? null,
  };
}
