import { HISTORY_DAYS } from '../src/domain/bank-health';
import { categorizer, type Categorized } from '../src/domain/categorize';
import { italianDate, shiftDays } from '../src/domain/dates';
import type {
  Automation,
  BankAccount,
  Member,
  Rule,
  Skipped,
} from '../src/domain/model';
import { centsFromNumber } from '../src/domain/money';
import { reconcile } from '../src/domain/reconcile';
import { purchaseOf, readableDescription } from '../src/domain/bank-text';
import { normalizeDescription } from '../src/domain/rules';
import {
  BankError,
  enableBanking,
  RATE_LIMIT,
  bankTransaction,
  type EnableBanking,
  type Presence,
} from './enable-banking';
import { recordAccount, recordFields } from './bank-fields';
import { appOf, canStoreKeys, draftOf, keysFor } from './bank-keys';
import type { Env } from './env';
import {
  CARD_SETTLEMENT,
  completeTransfers,
  debitedOn,
  mergeMisplaced,
  settleFamily,
  settleHistory,
} from './family-money';
import { updateRecurring } from './recurring';
import { forgetPages, HISTORY_PENDING, historyUntil } from './bank-history';

export const SOURCE = 'Open banking';
/** Ogni lettura riprende da due settimane prima: alcune operazioni arrivano tardi. */
const OVERLAP_DAYS = 14;

const LOAN_PAYMENT = /finanziamento rateale|rata mutuo/i;
const LOAN_CAPITAL = /quota capitale\s*:?\s*(\d+(?:,\d{2})?)/i;

export const romeDate = (now = new Date()) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Rome' }).format(now);
const message = (cause: unknown) =>
  cause instanceof BankError
    ? cause.message
    : 'Aggiornamento non riuscito. Cash riprova alla prossima lettura.';

interface BankRow {
  ref: string;
  /** Il giorno dell'acquisto, se la banca lo scrive. */
  date: string;
  time: string | null;
  /** Il giorno in cui la banca l'ha registrato. */
  bankDate: string;
  description: string;
  notes: string;
  amount: number;
}

/** Gli stati dei pagamenti fatti ma non ancora registrati dalla banca. */
const PENDING = ['PDNG', 'HOLD'];

/**
 * Solo movimenti contabilizzati in euro: quelli in attesa possono cambiare.
 * Le righe che non si possono importare si contano, così chi guarda il conto
 * sa che manca qualcosa invece di scoprirlo dal saldo.
 */
export function readTransactions(
  list: unknown[],
  statuses = ['BOOK'],
  /** Chi è ancora in attesa può non avere una data. */
  fallbackDate?: string,
): { rows: BankRow[]; skipped: Skipped } {
  const seen = new Map<string, number>();
  const refs = new Set<string>();
  const skipped: Skipped = {};
  const skip = (reason: keyof Skipped): BankRow[] => {
    skipped[reason] = (skipped[reason] ?? 0) + 1;
    return [];
  };
  const rows = list.flatMap((raw) => {
    const parsed = bankTransaction.safeParse(raw);
    if (!parsed.success) return skip('shape');
    const item = parsed.data;
    if (!statuses.includes(item.status)) return [];
    if (item.transaction_amount.currency !== 'EUR') return skip('currency');
    const date =
      item.transaction_date ??
      item.booking_date ??
      item.value_date ??
      fallbackDate;
    const cents = centsFromNumber(Number(item.transaction_amount.amount));
    if (!date || cents === undefined) return skip('shape');
    // Non sposta il saldo: non manca a nessuno.
    if (!cents) return [];
    // Senza il verso sarebbe un'entrata inventata: meglio non importarla.
    const sign = { CRDT: 1, DBIT: -1 }[item.credit_debit_indicator];
    if (!sign) return skip('sign');
    const amount = sign * Math.abs(cents);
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
    const iban = (
      amount < 0 ? item.creditor_account?.iban : item.debtor_account?.iban
    )?.replace(/\s/g, '');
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
        time: null,
        ...purchaseOf(text, date),
        bankDate: date,
        amount,
        description: readableDescription(text).slice(0, 120).trim(),
        // L'IBAN dell'altra parte dice se il denaro resta in famiglia.
        notes:
          iban && !text.replace(/\s/g, '').includes(iban)
            ? `${text.slice(0, 950)} IBAN ${iban}`
            : text.slice(0, 1000),
      },
    ];
  });
  return { rows, skipped };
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

interface Stored {
  id: string;
  date: string;
  bankDate: string | null;
  amount: number;
  ref: string | null;
  notes: string;
  text: string;
}

interface Target {
  /** Conto di Cash. */
  accountId: string;
  bankAccountId: string;
  uid: string;
  syncedTo: string | null;
  /** Una carta dà il credito disponibile, che non si confronta con Cash. */
  compares: number;
  createdBy: string;
}

/**
 * Quanto chiedere alla banca. Intesa accetta circa quattro richieste al giorno
 * per conto senza il titolare, e movimenti e saldo ne sono due.
 * - `all`: movimenti e saldo, quando il titolare è presente.
 * - `movements`: solo i movimenti, al mattino, dopo le registrazioni della notte.
 * - `check`: solo il saldo; i movimenti se non è quello di Cash.
 */
type Reading = 'all' | 'movements' | 'check';

/**
 * Un conto della banca abbinato a un altro conto di Cash porterebbe una copia di
 * tutti i movimenti già letti. Si toglie l'abbinamento e si spiega perché.
 */
async function refuseCopy(
  db: D1Database,
  target: Target,
  fetched: { ref: string; bankDate: string; amount: number }[],
): Promise<void> {
  const copy = await db
    .prepare(
      `SELECT a.name, count(*) AS count FROM json_each(?1) r
        JOIN transactions t ON t.bank_ref = r.value ->> 'ref'
          AND t.amount = r.value ->> 'amount' 
          AND coalesce(t.bank_date, t.date) = r.value ->> 'date'
        JOIN accounts a ON a.id = t.account_id
        WHERE t.account_id <> ?2
        GROUP BY a.id ORDER BY count DESC LIMIT 1`,
    )
    .bind(
      JSON.stringify(
        fetched.map(({ ref, bankDate, amount }) => ({
          ref,
          date: bankDate,
          amount,
        })),
      ),
      target.accountId,
    )
    .first<{ name: string; count: number }>();
  if (!copy || copy.count < 3 || copy.count < fetched.length / 2) return;
  await db
    .prepare('UPDATE bank_login_accounts SET account_id = NULL WHERE id = ?')
    .bind(target.bankAccountId)
    .run();
  throw new BankError(
    `I movimenti di questo conto sono già in «${copy.name}». Per non contarli due volte ho tolto l’abbinamento: in Banche collegate scegli «${copy.name}».`,
  );
}

const balanceCents = (balance?: { balance_amount: { amount: string } }) =>
  balance
    ? (centsFromNumber(Number(balance.balance_amount.amount)) ?? null)
    : null;

/** Con più movimenti il periodo letto li comprende comunque. */
const MAX_REFS = 1000;

/** Separa i movimenti nuovi da quelli che in Cash ci sono già. */
export async function matchRows(
  db: D1Database,
  accountId: string,
  fetched: BankRow[],
  from: string,
): Promise<{
  fresh: BankRow[];
  claimed: Claim[];
  /** La somma dei movimenti che la banca non aveva ancora dato. */
  arrived: number;
}> {
  const dates = fetched.flatMap((row) => [row.date, row.bankDate]).sort();
  const { results: stored } = await db
    .prepare(
      `SELECT id, date, bank_date AS bankDate, amount, bank_ref AS ref, notes,
          description || ' ' || notes AS text
        FROM transactions WHERE account_id = ?1
          AND (date BETWEEN ?2 AND ?3 OR bank_date BETWEEN ?2 AND ?3
            OR bank_ref IN (SELECT value FROM json_each(?4)))`,
    )
    .bind(
      accountId,
      shiftDays(dates[0] ?? from, -6),
      shiftDays(dates.at(-1) ?? from, 6),
      JSON.stringify(fetched.slice(0, MAX_REFS).map((row) => row.ref)),
    )
    .all<Stored>();

  // Alcune banche numerano i movimenti del giorno e potrebbero rinumerarli: il
  // codice vale solo se anche il resto coincide.
  const byRef = new Map(
    stored.flatMap((item) => (item.ref ? [[item.ref, item] as const] : [])),
  );
  const seen = new Set<Stored>();
  let rows = fetched.flatMap((row) => {
    const same = byRef.get(row.ref);
    const found =
      same && (same.amount === row.amount || same.notes === row.notes)
        ? same
        : byRef.get(`${row.ref}~${row.amount}`);
    if (!found) return [{ ...row, text: row.notes }];
    seen.add(found);
    return [];
  });
  const fromBank = ({ ref }: Stored) =>
    ref !== null && !ref.startsWith('carta:');
  const claimed: Claim[] = [];
  const claim = (candidates: Stored[], tolerance: number) => {
    const matches = reconcile(rows, candidates, tolerance);
    rows = rows.filter((row, index) => {
      const match = matches[index];
      if (match === undefined) return true;
      const item = candidates[match]!;
      claimed.push({ id: item.id, ref: row.ref, bankDate: row.bankDate });
      if (item.ref) byRef.delete(item.ref);
      return false;
    });
  };
  // Prima quelli a cui la banca ha cambiato codice, poi quelli scritti a mano,
  // importati da un file o in attesa del loro accredito sulla carta.
  claim(
    stored.filter(
      (item) =>
        fromBank(item) &&
        !seen.has(item) &&
        (item.bankDate ?? item.date) >= from,
    ),
    0,
  );
  const arrived = rows.reduce((sum, row) => sum + row.amount, 0);
  claim(
    stored.filter((item) => !fromBank(item)),
    5,
  );
  const fresh = rows.map((row) => ({
    ...row,
    ref: byRef.has(row.ref) ? `${row.ref}~${row.amount}` : row.ref,
  }));
  return { fresh, claimed, arrived };
}

interface Claim {
  id: string;
  ref: string;
  bankDate: string;
}
const chunks = <T>(list: T[], size = 500): T[][] =>
  Array.from({ length: Math.ceil(list.length / size) }, (_, index) =>
    list.slice(index * size, (index + 1) * size),
  );

/** Dà il codice della banca ai movimenti che c'erano già. */
export function claimStatements(db: D1Database, claimed: Claim[]) {
  const parts = chunks(claimed).map((part) => JSON.stringify(part));
  return [
    // In due passi, perché due movimenti possono scambiarsi il codice.
    ...parts.map((part) =>
      db
        .prepare(
          `UPDATE transactions SET bank_ref = 'cambio:' || id
            WHERE id IN (SELECT value ->> 'id' FROM json_each(?))`,
        )
        .bind(part),
    ),
    ...parts.map((part) =>
      db
        .prepare(
          `UPDATE transactions SET bank_ref = c.value ->> 'ref',
              bank_date = c.value ->> 'bankDate'
            FROM json_each(?1) c
            WHERE transactions.id = c.value ->> 'id'`,
        )
        .bind(part),
    ),
  ];
}

/** Prepara i movimenti nuovi di un conto, con la loro categoria. */
export async function bankRows(
  db: D1Database,
  accountId: string,
  fresh: BankRow[],
) {
  const categories = fresh.length ? await loadCategorizer(db) : undefined;
  return fresh.map((row) => ({
    ...row,
    id: crypto.randomUUID(),
    accountId,
    categoryId: CARD_SETTLEMENT.test(row.notes)
      ? null
      : (categories!.bank(row.notes) ??
        categories!.bank(row.description) ??
        null),
    excluded: 0,
  }));
}
type NewRow = Awaited<ReturnType<typeof bankRows>>[number];

export const insertStatements = (
  db: D1Database,
  rows: NewRow[],
  createdBy: string,
) =>
  chunks(rows).map((part) =>
    db
      .prepare(
        `INSERT INTO transactions (id, date, time, bank_date, description, amount,
            account_id, category_id, notes, excluded, bank_ref, created_by)
          SELECT value ->> 'id', value ->> 'date', value ->> 'time',
            value ->> 'bankDate', value ->> 'description',
            value ->> 'amount', value ->> 'accountId', value ->> 'categoryId',
            value ->> 'notes', value ->> 'excluded', value ->> 'ref', ?2
          FROM json_each(?1) WHERE true ON CONFLICT DO NOTHING`,
      )
      .bind(JSON.stringify(part), createdBy),
  );

/**
 * Dà la data vera agli acquisti arrivati quando Cash usava quella contabile.
 * Restano come sono le righe di un estratto, che ha già la data giusta, e i
 * trasferimenti, che hanno la stessa data sui due lati.
 */
async function correctDates(db: D1Database): Promise<void> {
  const { results } = await db
    .prepare(
      `SELECT id, date, notes, transfer_id AS transferId FROM transactions
        WHERE bank_ref IS NOT NULL AND bank_date IS NULL
          AND import_key IS NULL`,
    )
    .all<{
      id: string;
      date: string;
      notes: string;
      transferId: string | null;
    }>();
  if (!results.length) return;
  const rows = results.map(({ id, date, notes, transferId }) => ({
    id,
    ...(transferId ? undefined : purchaseOf(notes, date)),
  }));
  await db.batch(
    chunks(rows).map((part) =>
      db
        .prepare(
          `UPDATE transactions SET bank_date = date,
              date = coalesce(r.value ->> 'date', date),
              time = coalesce(time, r.value ->> 'time')
            FROM json_each(?) r WHERE transactions.id = r.value ->> 'id'
              AND bank_date IS NULL`,
        )
        .bind(JSON.stringify(part)),
    ),
  );
}

async function syncAccount(
  db: D1Database,
  bank: EnableBanking,
  target: Target,
  today: string,
  wanted: Reading,
): Promise<number> {
  const { accountId, bankAccountId, createdBy } = target;
  const reading =
    !target.syncedTo || wanted === 'all'
      ? 'all'
      : target.compares
        ? wanted
        : 'movements';
  let money: Awaited<ReturnType<EnableBanking['balance']>> | undefined;
  const saveBalance = () =>
    db
      .prepare(
        `UPDATE bank_login_accounts SET balance = ?, balance_date = ?,
            spendable = ? WHERE id = ?`,
      )
      .bind(
        balanceCents(money!.booked),
        money!.booked ? (money!.booked.reference_date ?? today) : null,
        balanceCents(money!.spendable),
        bankAccountId,
      );
  const readBalance = async () => {
    money = await bank.balance(target.uid);
    await recordFields(
      db,
      bankAccountId,
      'balances',
      // Il tipo di saldo è un codice: distingue i saldi che la banca dà.
      money.raw.map((item) => ({ [item.balance_type]: item })),
    );
  };
  if (reading === 'check') {
    await readBalance();
    const cash = await db
      .prepare(
        `SELECT opening_balance + (SELECT ifnull(sum(amount), 0)
            FROM transactions WHERE account_id = accounts.id) AS balance
          FROM accounts WHERE id = ?`,
      )
      .bind(accountId)
      .first<number>('balance');
    // Stesso saldo: la banca non ha registrato niente di nuovo.
    if (money!.booked && balanceCents(money!.booked) === cash) {
      await saveBalance().run();
      return 0;
    }
  }
  const last = await db
    .prepare(
      `SELECT max(date) AS date FROM transactions
        WHERE account_id = ? AND (import_key IS NOT NULL OR bank_ref IS NOT NULL)`,
    )
    .bind(accountId)
    .first<{ date: string | null }>();
  const oldest = shiftDays(today, -HISTORY_DAYS);
  const known = target.syncedTo ?? last?.date;
  const resumed = known ? shiftDays(known, -OVERLAP_DAYS) : oldest;
  const from = resumed > oldest ? resumed : oldest;
  const list = await bank.transactions(target.uid, from);
  const { rows: fetched, skipped } = readTransactions(list);
  const refs = new Set(fetched.map((row) => row.ref));
  const pending = readTransactions(list, PENDING, today)
    .rows.filter((row) => !refs.has(row.ref))
    .map(({ bankDate, amount, description }) => ({
      date: bankDate,
      amount,
      description,
    }));
  if (reading === 'all') await readBalance();

  if (!target.syncedTo) await refuseCopy(db, target, fetched);
  const { fresh, claimed, arrived } = await matchRows(
    db,
    accountId,
    fetched,
    from,
  );
  const loans = await debitedOn(db, 'loan', accountId);
  // Con due mutui sullo stesso conto non si sa quale rata è stata pagata.
  const loanId = loans.length === 1 ? loans[0] : undefined;

  const added = await bankRows(db, accountId, fresh);
  for (const row of fresh) {
    if (row.amount < 0 && loanId && LOAN_PAYMENT.test(row.notes)) {
      const capital = await loanCapital(db, loanId, row);
      if (capital)
        added.push({
          id: crypto.randomUUID(),
          accountId: loanId,
          ref: `rata:${row.ref}`,
          date: row.date,
          time: null,
          bankDate: row.bankDate,
          description: 'Quota capitale rata mutuo',
          notes: 'La rata intera è tra le uscite del conto',
          amount: capital,
          categoryId: null,
          excluded: 1,
        });
    }
  }

  const inserts = insertStatements(db, added, createdBy);
  const claims = claimStatements(db, claimed);
  const results = await db.batch([
    ...claims,
    ...inserts,
    db
      .prepare(
        `UPDATE bank_login_accounts SET synced_to = ?, pending = ?,
            skipped = ? WHERE id = ?`,
      )
      .bind(
        today,
        JSON.stringify(pending),
        JSON.stringify(skipped),
        bankAccountId,
      ),
    // Senza il saldo vero, quello di prima più i movimenti arrivati: il
    // prossimo controllo dirà se è giusto.
    ...(money
      ? [saveBalance()]
      : target.compares
        ? [
            db
              .prepare(
                `UPDATE bank_login_accounts SET balance = balance + ?1,
                    balance_date = ?2 WHERE id = ?3 AND ?1 <> 0`,
              )
              .bind(arrived, today, bankAccountId),
          ]
        : []),
    // Insieme ai movimenti: se si perdesse, nessuna lettura lo rifarebbe.
    ...(target.syncedTo ? [] : [openingFromBank(db, target.bankAccountId)]),
  ]);
  await recordCoverage(db, target, from, today, fresh.length);
  await recordFields(db, target.bankAccountId, 'transactions', list);
  return results
    .slice(claims.length, claims.length + inserts.length)
    .reduce((sum, result) => sum + result.meta.changes, 0);
}

/**
 * La banca dà solo i movimenti recenti: alla prima lettura il saldo di partenza
 * si ricava dal suo, qualunque cosa ci fosse già nel conto. Dopo, una differenza
 * si mostra invece di coprirla: può indicare un movimento doppio o mancante.
 * Una carta dà il credito disponibile, che non è un saldo.
 */
const openingFromBank = (db: D1Database, bankAccountId: string) =>
  db
    .prepare(
      `UPDATE accounts SET opening_balance = b.balance - (
            SELECT ifnull(sum(amount), 0) FROM transactions
              WHERE account_id = accounts.id)
        FROM bank_login_accounts b
        WHERE b.id = ? AND b.account_id = accounts.id
          AND b.balance IS NOT NULL
          AND accounts.kind IN ('bank', 'savings')`,
    )
    .bind(bankAccountId);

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

/** Il lavoro del mattino, `runDaily`. Gli orari sono UTC. */
export const DAILY_CRON = '15 5 * * *';
/** Le letture dopo quella del mattino. */
export const BANKS_CRON = '15 11,16,20 * * *';
/** Oltre, anche un limite della banca diventa un problema da mostrare. */
const QUIET_HOURS = 36;

/**
 * Legge i nuovi movimenti delle banche; un errore non ferma le altre. Con
 * `present`, chi ha chiesto la lettura, legge solo le sue: gli altri titolari non
 * sono presenti e per loro conterebbe nel limite giornaliero della banca.
 */
export async function syncBanks(
  env: Env,
  present?: { memberId: string; presence: Presence },
  reading: Reading = present ? 'all' : 'check',
): Promise<{
  added: number;
  errors: string[];
}> {
  const db = env.DB;
  const today = romeDate();
  const since = (await db
    .prepare("SELECT datetime('now') AS now")
    .first<string>('now'))!;
  const { results: logins } = await db
    .prepare(
      `SELECT l.id, l.bank, l.valid_until AS validUntil, l.own_app AS ownApp,
          l.member_id AS memberId, m.name,
          count(*) OVER (PARTITION BY l.bank) AS logins
        FROM bank_logins l JOIN members m ON m.id = l.member_id
        WHERE ?1 IS NULL OR l.member_id = ?1
        ORDER BY l.bank, m.name`,
    )
    .bind(present?.memberId ?? null)
    .all<{
      id: string;
      bank: string;
      validUntil: string;
      ownApp: number;
      memberId: string;
      name: string;
      logins: number;
    }>();
  // Se l'unione di uno storico si è fermata a metà, prima si completa.
  await settleHistory(db);
  await correctDates(db);
  let added = 0;
  const errors: string[] = [];
  for (const login of logins) {
    let error: string | null = null;
    let limited = false;
    try {
      if (login.validUntil <= new Date().toISOString())
        throw new BankError(
          'L’autorizzazione della banca è scaduta: rinnovala.',
        );
      const { results: accounts } = await db
        .prepare(
          `SELECT b.id AS bankAccountId, b.uid, b.account_id AS accountId,
              b.synced_to AS syncedTo,
              a.kind IN ('bank', 'savings') AS compares, a.name
            FROM bank_login_accounts b JOIN accounts a ON a.id = b.account_id
            WHERE b.login_id = ? AND b.uid IS NOT NULL`,
        )
        .bind(login.id)
        .all<Omit<Target, 'createdBy'> & { name: string }>();
      if (accounts.length) {
        const bank = await enableBanking(
          await keysFor(env, login.memberId, Boolean(login.ownApp)),
          present?.presence,
        );
        // Un conto alla volta: se uno non si legge, gli altri arrivano lo stesso.
        const failed: { name: string; cause: unknown }[] = [];
        for (const { name, ...account } of accounts)
          try {
            added += await syncAccount(
              db,
              bank,
              { ...account, createdBy: login.memberId },
              today,
              reading,
            );
            if (present)
              await recordAccount(db, account.bankAccountId, () =>
                bank.details(account.uid),
              );
          } catch (cause) {
            // Con la chiave o l'autorizzazione non valide falliscono tutti.
            if (cause instanceof BankError && cause.stops) throw cause;
            if (!(cause instanceof BankError)) console.error(cause);
            failed.push({ name, cause });
          }
        if (failed.length) {
          const texts = failed.map((item) => message(item.cause));
          const same = new Set(texts).size === 1;
          error =
            failed.length === accounts.length && same
              ? texts[0]!
              : failed
                  .map((item, index) => `«${item.name}»: ${texts[index]}`)
                  .join(' ');
          // Il limite è per conto: tace solo se è l'unico problema.
          limited = failed.every(
            ({ cause }) =>
              cause instanceof BankError && cause.code === RATE_LIMIT,
          );
        }
      }
    } catch (cause) {
      if (!(cause instanceof BankError)) console.error(cause);
      error = message(cause);
      limited = cause instanceof BankError && cause.code === RATE_LIMIT;
    }
    if (error)
      errors.push(
        `${login.bank}${login.logins > 1 ? ` (${login.name})` : ''}: ${error}`,
      );
    await db
      .prepare(
        // Un limite raggiunto si risolve da solo alla lettura seguente: non è un
        // errore da mostrare, finché l'ultima riuscita è recente.
        `UPDATE bank_logins SET last_error = iif(?3 AND last_sync_at >
              datetime('now', '-${QUIET_HOURS} hours'), NULL, ?1),
          last_sync_at = CASE WHEN ?1 IS NULL THEN datetime('now') ELSE last_sync_at END
          WHERE id = ?2`,
      )
      .bind(error, login.id, Number(limited))
      .run();
  }
  await mergeMisplaced(db);
  await settleFamily(db);
  await completeTransfers(db, since);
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
    db.prepare(`SELECT id, date, merchant, amount, notes,
        member_id AS memberId FROM paypal_receipts
      WHERE transaction_id IS NULL ORDER BY date, id`),
    db.prepare(`SELECT t.id, coalesce(t.bank_date, t.date) AS date, t.amount, t.notes,
        t.account_id AS accountId, a.owner_id AS ownerId
      FROM transactions t JOIN accounts a ON a.id = t.account_id
      WHERE t.amount < 0 AND t.transfer_id IS NULL
        AND (t.import_key IS NOT NULL OR t.bank_ref IS NOT NULL)
        AND t.description || ' ' || t.notes LIKE '%paypal%'
        AND t.description NOT LIKE '%(PayPal)'
        AND NOT EXISTS (
          SELECT 1 FROM paypal_receipts r WHERE r.transaction_id = t.id)
      ORDER BY 2`),
  ])) as unknown as [
    D1Result<{
      id: string;
      date: string;
      merchant: string;
      amount: number;
      notes: string;
      memberId: string | null;
    }>,
    D1Result<{
      id: string;
      date: string;
      amount: number;
      notes: string;
      accountId: string;
      ownerId: string | null;
    }>,
  ];
  if (!open.results.length || !debits.results.length) return 0;
  const categories = await loadCategorizer(db);
  const free = [...debits.results];
  const updates: D1PreparedStatement[] = [];
  for (const receipt of open.results) {
    const possible = free.filter(
      (item) =>
        item.amount === -receipt.amount &&
        // La ricevuta di una persona non riguarda il conto di un'altra.
        (!receipt.memberId ||
          !item.ownerId ||
          item.ownerId === receipt.memberId) &&
        item.date >= shiftDays(receipt.date, -1) &&
        item.date <= shiftDays(receipt.date, 12),
    );
    const [debit] = possible;
    // Lo stesso importo su due conti: meglio nessun nome che quello sbagliato.
    if (!debit || possible.some((item) => item.accountId !== debit.accountId))
      continue;
    free.splice(free.indexOf(debit), 1);
    updates.push(
      db
        .prepare(
          `UPDATE transactions SET description = ?1, notes = ?2,
              category_id = coalesce(category_id, ?3),
              updated_at = datetime('now') WHERE id = ?4`,
        )
        .bind(
          `${receipt.merchant} (PayPal)`,
          [receipt.notes, debit.notes]
            .filter(Boolean)
            .join('. ')
            .slice(0, 1000),
          categories.paypal(receipt.merchant),
          debit.id,
        ),
      db
        .prepare('UPDATE paypal_receipts SET transaction_id = ? WHERE id = ?')
        .bind(debit.id, receipt.id),
    );
  }
  if (updates.length) await db.batch(updates);
  return updates.length / 2;
}

interface Quote {
  /** In percentuale del nominale. */
  price: number;
  /** Il giorno dell'ultimo contratto: la mattina presto è quello prima. */
  date: string;
  /** Solo per cedole fisse: le altre non si possono ricavare. */
  coupon?: { rate: number; months: number; maturity: string };
}

const COUPON_MONTHS: Record<string, number> = {
  trimestrale: 3,
  semestrale: 6,
  annuale: 12,
};
const shortDate = (text: string | undefined) =>
  italianDate((text ?? '').replace(/(\d{2})$/, '20$1'));
const italianNumber = (text: string | undefined) =>
  Number((text ?? '').replace(',', '.'));

/** Legge la scheda di un BTP sul MOT di Borsa Italiana. */
export function readQuote(
  html: string,
  isin: string,
  today: string,
): Quote | undefined {
  if (!html.includes(isin)) return undefined;
  const price = italianNumber(
    /-formatPrice">\s*<strong>\s*(\d{1,3}(?:,\d{1,6})?)\s*</.exec(html)?.[1],
  );
  if (!(price > 0)) return undefined;
  const traded = shortDate(
    /Ultimo Contratto:\s*<strong>\s*(\d{2}\/\d{2}\/\d{2})\b/.exec(html)?.[1],
  );
  const cell = (label: string) =>
    new RegExp(
      `>\\s*${label}\\s*</strong>(?:\\s|</?(?:span|td)\\b[^>]*>)*([^<]*)`,
    )
      .exec(html)?.[1]
      ?.trim();
  const rate = italianNumber(cell('Tasso Cedola Periodale'));
  const months =
    COUPON_MONTHS[
      (cell('Periodicit(?:&agrave;|à) cedola') ?? '').toLowerCase()
    ];
  const maturity = shortDate(cell('Scadenza'));
  const fixed = cell('Struttura Bond') === 'Plain Vanilla';
  return {
    price,
    date: traded && traded <= today ? traded : today,
    ...(fixed && !cell('Indicizzazione') && rate > 0 && months && maturity
      ? { coupon: { rate, months, maturity } }
      : {}),
  };
}

async function btpQuote(isin: string): Promise<Quote | undefined> {
  const response = await fetch(
    `https://www.borsaitaliana.it/borsa/obbligazioni/mot/btp/scheda/${isin}.html?lang=it`,
    {
      headers: { 'User-Agent': 'Mozilla/5.0 (compatible; Cash)' },
      signal: AbortSignal.timeout(20_000),
    },
  );
  return response.ok
    ? readQuote(await response.text(), isin, romeDate())
    : undefined;
}

/**
 * Porta il saldo dei titoli al valore di mercato e salva quello del giorno. Se
 * fallisce resta l'ultimo.
 */
export async function updateQuotes(db: D1Database): Promise<void> {
  const { results } = await db
    .prepare(
      `SELECT id, isin, nominal FROM accounts WHERE kind = 'investment'
        AND archived = 0 AND isin IS NOT NULL AND nominal IS NOT NULL`,
    )
    .all<{ id: string; isin: string; nominal: number }>();
  for (const account of results) {
    const quote = await btpQuote(account.isin).catch(() => undefined);
    if (!quote) {
      console.error('Quotazione non disponibile', account.isin);
      continue;
    }
    const value = Math.round((account.nominal * quote.price) / 100);
    await db.batch([
      db
        .prepare(
          `UPDATE accounts SET opening_balance = ?1 - (
              SELECT ifnull(sum(amount), 0) FROM transactions
              WHERE account_id = accounts.id), quoted_at = datetime('now'),
              coupon_rate = ?3, coupon_months = ?4, maturity = ?5
            WHERE id = ?2`,
        )
        .bind(
          value,
          account.id,
          quote.coupon?.rate ?? null,
          quote.coupon?.months ?? null,
          quote.coupon?.maturity ?? null,
        ),
      db
        .prepare(
          `INSERT INTO account_values (account_id, date, amount, price, source)
            VALUES (?, ?, ?, ?, 'quote')
            ON CONFLICT (account_id, date) DO UPDATE SET
              amount = excluded.amount, price = excluded.price,
              source = excluded.source`,
        )
        .bind(account.id, quote.date, value, quote.price),
    ]);
  }
}

/** Il lavoro di ogni mattina: la prima lettura delle banche e le quotazioni. */
export async function runDaily(env: Env): Promise<void> {
  const results = await Promise.allSettled([
    syncBanks(env, undefined, 'movements'),
    updateQuotes(env.DB),
  ]);
  for (const result of results)
    if (result.status === 'rejected') console.error(result.reason);
  // Una banca in errore ha già il suo avviso: qui si segna che il lavoro è
  // arrivato in fondo. Se questa data invecchia, la Panoramica lo dice.
  if (results.every((result) => result.status === 'fulfilled'))
    await env.DB.prepare(
      `INSERT INTO settings (key, value) VALUES ('daily_at', datetime('now'))
        ON CONFLICT DO UPDATE SET value = excluded.value`,
    ).run();
}

export const redirectUrl = (origin: string) => `${origin}/api/bank/callback`;

/** Le chiavi per un nuovo consenso di questa persona. */
async function keysToConnect(env: Env, me: Member) {
  const app = await appOf(env, me.id);
  if (!app)
    throw new BankError(
      'Prima carica la tua chiave di Enable Banking, in Conti → Banche collegate.',
    );
  const own = app === 'own';
  return { own, bank: await enableBanking(await keysFor(env, me.id, own)) };
}

/** Le banche italiane che si possono collegare. */
export async function listBanks(env: Env, me: Member): Promise<string[]> {
  const { bank } = await keysToConnect(env, me);
  const names = (await bank.banks()).map((item) => item.name);
  return [...new Set(names)].sort((a, b) => a.localeCompare(b, 'it'));
}

/** Avvia il consenso: restituisce la pagina su cui autorizzare la banca. */
export async function startConnection(
  env: Env,
  origin: string,
  me: Member,
  target: { bank: string; accountId?: string; loginId?: string },
): Promise<string> {
  const { own, bank } = await keysToConnect(env, me);
  const aspsp = await bank.bank(target.bank);
  const seconds = Math.min(
    aspsp.maximum_consent_validity || 90 * 86_400,
    180 * 86_400,
  );
  // Un minuto di margine: la banca rifiuta una durata oltre il massimo.
  const validUntil = new Date(Date.now() + (seconds - 60) * 1000).toISOString();
  const state = crypto.randomUUID();
  // Lo storico si recupera una volta per conto: chiederlo ancora può costare
  // una conferma in più.
  const read = target.loginId
    ? await env.DB.prepare(
        `SELECT min(history_from IS NOT NULL) AS read FROM bank_login_accounts
          WHERE login_id = ? AND account_id IS NOT NULL`,
      )
        .bind(target.loginId)
        .first<number | null>('read')
    : null;
  const { url } = await bank.authorize({
    history: !read,
    aspsp,
    validUntil,
    state,
    redirectUrl: redirectUrl(origin),
  });
  if (!url.startsWith('https://'))
    throw new BankError('Enable Banking ha risposto con un indirizzo errato.');
  await env.DB.batch([
    env.DB.prepare(
      "DELETE FROM bank_requests WHERE created_at < datetime('now', '-1 day')",
    ),
    env.DB.prepare(
      `INSERT INTO bank_requests
        (state, bank, member_id, own_app, valid_until, account_id, login_id)
        VALUES (?, ?, ?, ?, ?, ?, ?)`,
    ).bind(
      state,
      target.bank,
      me.id,
      Number(own),
      validUntil,
      target.accountId ?? null,
      target.loginId ?? null,
    ),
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
      `DELETE FROM bank_requests WHERE state = ? AND member_id = ?
        AND created_at > datetime('now', '-1 hour')
        RETURNING bank, account_id AS accountId, login_id AS loginId,
          own_app AS ownApp, valid_until AS validUntil`,
    )
    .bind(state, me.id)
    .first<{
      bank: string;
      accountId: string | null;
      loginId: string | null;
      ownApp: number;
      validUntil: string;
    }>();
  if (!request)
    throw new BankError('Autorizzazione scaduta o già usata: ripeti da capo.');
  const bank = await enableBanking(
    await keysFor(env, me.id, Boolean(request.ownApp)),
  );
  const session = await bank.session(code);
  if (!session.accounts.length)
    throw new BankError(
      'Nessun conto ricevuto: collega il conto anche all’app su Enable Banking con «Activate by linking accounts».',
    );

  // Gli stessi conti possono arrivare da un accesso già aperto: se è mio lo
  // sostituisco; un conto cointestato resta a chi lo ha collegato per primo.
  const { results: present } = await db
    .prepare(
      `SELECT b.id, l.id AS loginId, l.member_id AS memberId, l.bank, m.name,
          b.uid IS NOT NULL AND l.valid_until > ?2 AS live
        FROM bank_login_accounts b JOIN bank_logins l ON l.id = b.login_id
          JOIN members m ON m.id = l.member_id
        WHERE b.id IN (SELECT value FROM json_each(?1))`,
    )
    .bind(
      JSON.stringify(session.accounts.map((item) => item.identification_hash)),
      new Date().toISOString(),
    )
    .all<{
      id: string;
      loginId: string;
      memberId: string;
      bank: string;
      name: string;
      live: number;
    }>();
  const loginId =
    request.loginId ??
    present.find(
      (item) => item.memberId === me.id && item.bank === request.bank,
    )?.loginId ??
    crypto.randomUUID();
  const taken = new Map(
    present
      .filter((item) => item.live && item.loginId !== loginId)
      .map((item) => [item.id, item.name]),
  );
  const accounts = session.accounts.filter(
    (item) => !taken.has(item.identification_hash),
  );
  if (!accounts.length) {
    await bank.closeSession(session.session_id).catch(() => undefined);
    throw new BankError(
      `Questi conti sono già collegati da ${[...new Set(taken.values())].join(' e ')}.`,
    );
  }

  await db.batch([
    db
      .prepare(
        `INSERT INTO bank_logins
          (id, bank, member_id, own_app, session_id, valid_until, history_until)
          VALUES (?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT (id) DO UPDATE SET own_app = excluded.own_app,
            session_id = excluded.session_id,
            valid_until = excluded.valid_until,
            history_until = excluded.history_until, last_error = NULL`,
      )
      .bind(
        loginId,
        request.bank,
        me.id,
        request.ownApp,
        session.session_id,
        session.access?.valid_until ?? request.validUntil,
        historyUntil(),
      ),
    // Le chiavi delle pagine valgono solo per il consenso di prima.
    ...forgetPages(db, 'login_id', loginId),
    db
      .prepare('UPDATE bank_login_accounts SET uid = NULL WHERE login_id = ?')
      .bind(loginId),
    ...accounts.map((account) =>
      db
        .prepare(
          `INSERT INTO bank_login_accounts
            (id, login_id, uid, name, kind, holder, iban)
            VALUES (?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT (id) DO UPDATE SET login_id = excluded.login_id,
              uid = excluded.uid, name = excluded.name, kind = excluded.kind,
              holder = excluded.holder, iban = excluded.iban`,
        )
        .bind(
          account.identification_hash,
          loginId,
          account.uid ?? null,
          (account.product || account.details || account.name || 'Conto').slice(
            0,
            80,
          ),
          account.cash_account_type ?? '',
          account.name?.trim() || null,
          account.account_id?.iban?.replace(/\s/g, '') || null,
        ),
    ),
  ]);
  for (const account of accounts)
    await recordFields(db, account.identification_hash, 'account', [account]);
  // Con un solo conto, o una sola carta, del tipo chiesto l'abbinamento è
  // certo; gli altri li sceglie l'utente.
  const wanted = request.accountId
    ? await db
        .prepare('SELECT kind FROM accounts WHERE id = ?')
        .bind(request.accountId)
        .first<string>('kind')
    : null;
  const same = accounts.filter(
    (item) =>
      item.uid && (item.cash_account_type === 'CARD') === (wanted === 'card'),
  );
  if (wanted && same.length === 1)
    await db
      .prepare(
        `UPDATE bank_login_accounts SET account_id = ?1 WHERE id = ?2
          AND account_id IS NULL
          AND NOT EXISTS (
            SELECT 1 FROM bank_login_accounts WHERE account_id = ?1)`,
      )
      .bind(request.accountId, same[0]!.identification_hash)
      .run();
}

export async function disconnect(env: Env, id: string): Promise<boolean> {
  const row = await env.DB.prepare(
    `SELECT session_id AS session, member_id AS memberId, own_app AS ownApp
      FROM bank_logins WHERE id = ?`,
  )
    .bind(id)
    .first<{ session: string; memberId: string; ownApp: number }>();
  if (!row) return false;
  try {
    const keys = await keysFor(env, row.memberId, Boolean(row.ownApp));
    await (await enableBanking(keys)).closeSession(row.session);
  } catch (cause) {
    // Una sessione già chiusa non deve impedire di scollegare la banca.
    console.warn('Sessione non chiusa:', message(cause));
  }
  await env.DB.prepare('DELETE FROM bank_logins WHERE id = ?').bind(id).run();
  return true;
}

const BANK_ACCOUNT_KINDS: Record<string, string> = {
  CACC: 'Conto corrente',
  CARD: 'Carta',
  SVGS: 'Conto di risparmio',
  LOAN: 'Finanziamento',
};
/**
 * Come riconoscere un conto della banca. Spesso al posto del nome c'è
 * l'intestatario, uguale per tutti: allora si dice che cos'è, con le ultime
 * cifre dell'IBAN.
 */
export function bankAccountName(row: {
  name: string;
  kind: string;
  holder: string | null;
  iban: string | null;
}): string {
  const name =
    row.name === 'Conto' || row.name.trim() === row.holder
      ? (BANK_ACCOUNT_KINDS[row.kind] ?? 'Conto')
      : row.name;
  return row.iban ? `${name} ••${row.iban.slice(-4)}` : name;
}

/** Senza una persona, come nel controllo di salute, non ci sono chiavi da usare. */
export async function automationState(
  env: Env,
  me?: Member,
): Promise<Automation> {
  const db = env.DB;
  const [connections, accounts, settings, receipt] = (await db.batch([
    db.prepare(`SELECT l.id, l.bank, l.member_id AS memberId,
        l.valid_until AS validUntil, l.last_sync_at AS lastSyncAt,
        l.last_error AS lastError
      FROM bank_logins l JOIN members m ON m.id = l.member_id
      ORDER BY l.bank, m.name, l.id`),
    db.prepare(`SELECT b.id, b.login_id AS connectionId, b.name, b.kind,
        b.holder, b.iban,
        b.account_id AS accountId, b.uid IS NOT NULL AS available, b.balance,
        b.balance_date AS balanceDate, b.spendable, b.pending,
        b.history_from AS historyFrom, b.history_added AS historyAdded,
        ${HISTORY_PENDING} AS historyPending, b.skipped,
        b.synced_to AS syncedTo
      FROM bank_login_accounts b JOIN bank_logins l ON l.id = b.login_id
      ORDER BY b.name, b.id`),
    db.prepare(
      `SELECT key, value FROM settings
        WHERE key IN ('forwarding_confirmation', 'daily_at')`,
    ),
    db.prepare('SELECT max(created_at) AS at FROM paypal_receipts'),
  ])) as unknown as [
    D1Result<Automation['connections'][number]>,
    D1Result<
      Omit<BankAccount, 'pending' | 'skipped'> & {
        pending: string;
        skipped: string;
        holder: string | null;
        iban: string | null;
      }
    >,
    D1Result<{ key: string; value: string }>,
    D1Result<{ at: string | null }>,
  ];
  const setting = (key: string) =>
    settings.results.find((row) => row.key === key)?.value ?? null;
  return {
    bankApp: me ? await appOf(env, me.id) : null,
    bankAppDraft: me ? await draftOf(db, me.id) : null,
    canStoreKeys: canStoreKeys(env),
    connections: connections.results,
    bankAccounts: accounts.results.map(({ holder, iban, ...row }) => ({
      ...row,
      name: bankAccountName({ ...row, holder, iban }),
      available: Boolean(row.available),
      historyPending: Boolean(row.historyPending),
      pending: JSON.parse(row.pending) as BankAccount['pending'],
      skipped: JSON.parse(row.skipped) as Skipped,
    })),
    receiptsAddress: env.PAYPAL_INBOX?.trim() || null,
    forwardingConfirmation: setting('forwarding_confirmation'),
    dailyAt: setting('daily_at'),
    lastReceiptAt: receipt.results[0]?.at ?? null,
  };
}
