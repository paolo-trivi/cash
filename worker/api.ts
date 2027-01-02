import { Hono, type Context } from 'hono';
import { HTTPException } from 'hono/http-exception';
import * as z from 'zod';
import { bankAppDetails } from '../src/domain/bank-app';
import { isIsoDate, nextOccurrence, type Frequency } from '../src/domain/dates';
import { withImportKeys } from '../src/domain/import-keys';
import {
  BANKS,
  accessInput,
  accountInput,
  accountUpdateInput,
  accountOrderInput,
  bankAccountInput,
  bankAppInput,
  bankCheckInput,
  bankConnectInput,
  bankDraftInput,
  bankRegisterInput,
  budgetInput,
  bulkInput,
  canReceive,
  categoryInput,
  holderInput,
  importInput,
  investmentInput,
  memberInput,
  pastValuesInput,
  pushDeviceInput,
  pushEndpointInput,
  pushStateInput,
  receiptInput,
  recurringConfirmInput,
  recurringCreateInput,
  recurringInput,
  recurringSkipInput,
  reminderInput,
  ruleInput,
  taxReturnInput,
  type TaxReturn,
  taxScanInput,
  transactionCreateInput,
  transactionInput,
  transferFromInput,
  transferCreateInput,
  transferLinkInput,
  transferSeparateInput,
  type AccessState,
  type Account,
  type AccountImport,
  type Bootstrap,
  type Budget,
  type Category,
  type EventTotal,
  type ImportInput,
  type ImportResult,
  type Me,
  type Member,
  type PushState,
  type Recurring,
  type Suggestion,
  type Rule,
  type Transaction,
  type TransferResult,
  type Wealth,
} from '../src/domain/model';
import {
  AccessPolicyError,
  allowedEmails,
  isAdmin,
  managesAccess,
  setAllowed,
} from './access-policy';
import { reconcile } from '../src/domain/reconcile';
import { matchKeys, merchantKey } from '../src/domain/recurring';
import { matchRule } from '../src/domain/rules';
import {
  automationState,
  listBanks,
  redirectUrl,
  disconnect,
  finishConnection,
  romeDate,
  SOURCE,
  startConnection,
  syncBanks,
  updateQuotes,
} from './automation';
import { forgetPages, historyStep } from './bank-history';
import { checkDraft, registerDraft, saveApp, startDraft } from './bank-keys';
import { BankError, presenceOf } from './enable-banking';
import { panelToken } from './enable-banking-panel';
import type { Env } from './env';
import {
  claimSide,
  linkPair,
  mergeMisplaced,
  otherSide,
  settleFamily,
} from './family-money';
import { pushState, removeDevice, saveDevice, sendTest } from './notifications';
import { scanReceipt, scanTaxForm } from './receipts';
import {
  acceptSuggestion,
  deleteRecurring,
  dismissSuggestion,
  updateRecurring,
  usualAmount,
} from './recurring';

z.config(z.locales.it());

type ApiEnv = { Bindings: Env; Variables: { email: string; me: Me } };
type C = Context<ApiEnv>;

const fail = (
  status: 400 | 403 | 404 | 409 | 415 | 502,
  message: string,
): never => {
  throw new HTTPException(status, { message });
};
const missing = (): never =>
  fail(404, 'Elemento non trovato. Ricarica la pagina.');

async function input<T extends z.ZodType>(c: C, schema: T) {
  const body: unknown = await c.req.json().catch(() => undefined);
  const parsed = schema.safeParse(body);
  if (parsed.success) return parsed.data;
  const issue = parsed.error.issues[0]!;
  const row = issue.path[0] === 'rows' && typeof issue.path[1] === 'number';
  return fail(
    400,
    row
      ? `Movimento ${Number(issue.path[1]) + 1}: ${issue.message}`
      : issue.message,
  );
}

const run = async (statement: D1PreparedStatement) => {
  const { meta } = await statement.run();
  if (!meta.changes) missing();
};
const flags = <T extends object, K extends keyof T>(
  row: T,
  ...keys: K[]
): T => {
  const copy = { ...row };
  for (const key of keys) copy[key] = Boolean(copy[key]) as T[K];
  return copy;
};

/** Il conto si aggiorna da solo: importi e saldo li decide la banca. */
const LINKED = `EXISTS (SELECT 1 FROM bank_login_accounts b
  WHERE b.account_id = transactions.account_id)`;
/**
 * L'altra riga di un giroconto proposto. Vale solo finché tutte e due sono
 * ancora libere, opposte e non escluse: una modifica fa sparire la proposta
 * senza che ogni salvataggio debba ricordarsene.
 */
const hinted = (column: string) => `(SELECT other.${column}
  FROM transactions other
  WHERE other.transfer_hint = transactions.transfer_hint
    AND other.id <> transactions.id AND other.amount = -transactions.amount
    AND other.account_id <> transactions.account_id
    AND other.transfer_id IS NULL AND other.excluded = 0 AND other.apart = 0
    AND transactions.transfer_id IS NULL AND transactions.excluded = 0
    AND transactions.apart = 0)`;
const TRANSACTION_COLUMNS = `id, date, time, description, amount,
  account_id AS accountId, category_id AS categoryId, notes, excluded,
  exceptional, event, child_use AS childUse, created_by AS createdBy, paid_by AS paidBy, transfer_id AS transferId,
  (SELECT other.account_id FROM transactions other
    WHERE other.transfer_id = transactions.transfer_id
      AND other.id <> transactions.id) AS transferAccountId,
  (import_key IS NOT NULL OR bank_ref IS NOT NULL) AS imported,
  (bank_ref IS NOT NULL AND ${LINKED}) AS synced,
  ${hinted('id')} AS hintId, ${hinted('account_id')} AS hintAccountId`;

async function transaction(db: D1Database, id: string): Promise<Transaction> {
  const row = await db
    .prepare(`SELECT ${TRANSACTION_COLUMNS} FROM transactions WHERE id = ?`)
    .bind(id)
    .first<Transaction>();
  return row ? flags(row, 'excluded', 'imported', 'synced') : missing();
}

/**
 * Chi non è ancora entrato ha un segnaposto al posto dell'email: il prefisso e
 * l'email con cui entrerà, oppure il suo id. Con i due punti, non può
 * coincidere con l'email verificata da Access.
 */
const HOLDER = 'senza-accesso:';
const IS_HOLDER = `email LIKE '${HOLDER}%'`;
const MEMBER_COLUMNS = `id, name, iif(${IS_HOLDER}, NULL, email) AS email,
  iif(${IS_HOLDER} AND instr(email, '@'), substr(email, ${HOLDER.length + 1}),
    NULL) AS pendingEmail, child, birth_date AS birthDate`;

/**
 * Chi entra deve essere atteso: superare Access non basta, perché una regola
 * troppo larga («tutti quelli di un dominio») aprirebbe i conti a sconosciuti.
 * Cash registra da sé solo:
 * - la prima persona, quando nessuno è ancora entrato;
 * - chi è già stato aggiunto in Famiglia con quell'email;
 * - gli indirizzi in ACCESS_ADMINS.
 */
async function memberFor(env: Env, email: string): Promise<Me> {
  const db = env.DB;
  const find = db
    .prepare(
      `SELECT ${MEMBER_COLUMNS}, home, blocked FROM members WHERE email = ?`,
    )
    .bind(email);
  const read = async () => {
    const row = await find.first<Me & { blocked: number }>();
    if (!row) return undefined;
    const { blocked, ...member } = row;
    // La sessione di Access resta valida anche dopo che l'email è stata tolta.
    if (blocked) fail(403, 'Il tuo accesso a Cash è stato tolto.');
    return flags(member, 'child');
  };
  const existing = await read();
  if (existing) return existing;
  const local = email.split('@')[0]!.split(/[._+-]/)[0] || email;
  await db.batch([
    db
      .prepare('UPDATE members SET email = ?1 WHERE email = ?2')
      .bind(email, HOLDER + email),
    // Condizione e inserimento insieme: di due primi accessi ne passa uno.
    // Figli e intestatari hanno il segnaposto e non contano come «già entrati».
    db
      .prepare(
        `INSERT INTO members (id, email, name) SELECT ?1, ?2, ?3
          WHERE ?4 OR NOT EXISTS (SELECT 1 FROM members WHERE NOT ${IS_HOLDER})
          ON CONFLICT DO NOTHING`,
      )
      .bind(
        crypto.randomUUID(),
        email,
        local.charAt(0).toUpperCase() + local.slice(1),
        Number(isAdmin(env, email)),
      ),
  ]);
  return (
    (await read()) ??
    fail(
      403,
      `Cash non conosce ${email}. Chiedi a chi lo usa già di aggiungerti in Famiglia con questo indirizzo, poi riprova.`,
    )
  );
}

/** Da questo importo Cash chiede se una spesa fuori dalle scadenze tornerà. */
const UNUSUAL_CENTS = 500_00;
/** Lo stesso nome di una spesa già messa in un evento, in quei giorni. */
const SAME_EVENT_CENTS = 100_00;
const SAME_EVENT_DAYS = 90;
/** La categoria del movimento, e la sua principale, non sono escluse dai totali. */
const COUNTED_CATEGORY = `ifnull(category_id, '') NOT IN (SELECT g.id
  FROM categories g LEFT JOIN categories p ON p.id = g.parent_id
  WHERE g.excluded = 1 OR p.excluded = 1)`;
const UNUSUAL = `SELECT ${TRANSACTION_COLUMNS} FROM transactions
  WHERE exceptional IS NULL AND excluded = 0 AND transfer_id IS NULL
    AND ${hinted('id')} IS NULL
    AND recurring_id IS NULL AND date >= date('now', '-400 days')
    AND (amount <= -${UNUSUAL_CENTS} OR amount <= -${SAME_EVENT_CENTS}
      AND EXISTS (SELECT 1 FROM transactions e
        WHERE e.event IS NOT NULL AND e.exceptional > 0
          AND e.description = transactions.description
          AND abs(julianday(e.date) - julianday(transactions.date))
            <= ${SAME_EVENT_DAYS}))
    AND account_id IN (SELECT a.id FROM accounts a
      LEFT JOIN members m ON m.id = a.owner_id
      WHERE a.kind NOT IN ('loan', 'investment') AND ifnull(m.child, 0) = 0)
    AND ${COUNTED_CATEGORY}
  ORDER BY date DESC, id LIMIT 50`;
const CHILD_ACCOUNTS = `SELECT a.id FROM accounts a
  JOIN members m ON m.id = a.owner_id WHERE m.child = 1`;
/**
 * Tutti i prestiti e le restituzioni, più i passaggi fra un figlio e i grandi a
 * cui nessuno ha ancora dato un senso. Chi non ha mai preso in prestito non
 * deve spiegare ciò che mette da parte.
 */
const CHILD_MOVES = `SELECT ${TRANSACTION_COLUMNS} FROM transactions
  WHERE account_id IN (${CHILD_ACCOUNTS}) AND (child_use IN ('loan', 'repaid')
    OR child_use IS NULL AND excluded = 0 AND date >= date('now', '-400 days')
      AND transfer_id IN (SELECT o.transfer_id FROM transactions o
        WHERE o.account_id NOT IN (${CHILD_ACCOUNTS}))
      AND (amount < 0 OR EXISTS (SELECT 1 FROM transactions l
        WHERE l.child_use = 'loan' AND l.date <= transactions.date)))
  ORDER BY date DESC, id`;
/** I giroconti proposti degli ultimi mesi: la Panoramica chiede di deciderli. */
const TRANSFER_HINTS = `SELECT count(*) AS count, max(date) AS latest
  FROM transactions
  WHERE amount < 0 AND transfer_hint IS NOT NULL
    AND date >= date('now', '-400 days') AND ${hinted('id')} IS NOT NULL`;
/**
 * Contano gli stessi movimenti delle righe accanto (`countable`): non quelli
 * in una categoria esclusa. Il nome resta comunque fra quelli da proporre.
 */
const EVENTS = `SELECT max(event) AS name, sum(${COUNTED_CATEGORY}) AS count,
    sum(iif(${COUNTED_CATEGORY},
      iif(amount < 0, -1, 1) * min(exceptional, abs(amount)), 0)) AS amount
  FROM transactions
  WHERE event IS NOT NULL AND exceptional > 0 AND excluded = 0
    AND transfer_id IS NULL
  GROUP BY event COLLATE NOCASE ORDER BY max(date) DESC`;

/** Tutto ciò che l'app legge all'apertura; lo usa anche il controllo di salute. */
export async function readState(
  env: Env,
  me?: Member,
): Promise<Omit<Bootstrap, 'me'>> {
  const db = env.DB;
  const [
    members,
    accounts,
    categories,
    rules,
    recurring,
    suggestions,
    budgets,
    imports,
    years,
    events,
    unusual,
    childMoves,
    taxReturns,
    transferHints,
  ] = (await db.batch([
    db.prepare(`SELECT ${MEMBER_COLUMNS} FROM members ORDER BY name`),
    db.prepare(`SELECT a.id, a.name, a.kind,
        ifnull(a.bank_name, a.bank) AS bank, a.owner_id AS ownerId,
        ifnull((SELECT child FROM members WHERE id = a.owner_id), 0) AS child,
        a.in_child_name AS inChildName,
        a.debit_account_id AS debitAccountId,
        a.opening_balance AS openingBalance, a.archived, a.isin, a.nominal,
        a.quoted_at AS quotedAt, a.income_match AS incomeMatch,
        a.coupon_rate AS couponRate, a.coupon_months AS couponMonths,
        a.maturity,
        a.opening_balance + ifnull(sum(t.amount), 0) AS balance,
        count(t.id) AS count
      FROM accounts a LEFT JOIN transactions t ON t.account_id = a.id
      GROUP BY a.id ORDER BY a.archived, a.position, a.name`),
    db.prepare(`SELECT id, name, parent_id AS parentId, icon, excluded, income
      FROM categories ORDER BY name`),
    db.prepare(`SELECT id, match_text AS matchText, category_id AS categoryId
      FROM category_rules ORDER BY match_text`),
    db.prepare(`SELECT id, description, amount, account_id AS accountId,
        category_id AS categoryId, paid_by AS paidBy, frequency,
        next_date AS nextDate, active, notes, match_text AS matchText,
        variable, last_date AS lastDate, remind_days AS remindDays, paidDate,
        previous ->> 'amount' AS previousAmount,
        (SELECT min(date) FROM transactions
          WHERE recurring_id = r.id AND date > previous ->> 'date'
        ) AS changedDate
      FROM (SELECT *,
          (SELECT max(date) FROM transactions
            WHERE recurring_id = recurring.id) AS paidDate,
          (SELECT json_object('amount', ${usualAmount('t')}, 'date', t.date)
            FROM transactions t
            WHERE t.recurring_id = recurring.id AND NOT recurring.variable
              AND ${usualAmount('t')} NOT IN (0, recurring.amount)
            ORDER BY t.date DESC LIMIT 1) AS previous
        FROM recurring) r ORDER BY active DESC, next_date`),
    db.prepare(`SELECT merchant, description, amount, account_id AS accountId,
        category_id AS categoryId, frequency, next_date AS nextDate, variable,
        payments
      FROM recurring_suggestions WHERE dismissed = 0 ORDER BY amount`),
    db.prepare(`SELECT category_id AS categoryId, month, amount
      FROM budgets ORDER BY month`),
    db.prepare(`SELECT account_id AS accountId, date_from AS "from",
        date_to AS "to", file_name AS fileName, added, created_at AS createdAt
      FROM account_imports ORDER BY created_at DESC`),
    db.prepare(`SELECT DISTINCT CAST(substr(date, 1, 4) AS INTEGER) AS year
      FROM transactions ORDER BY year DESC`),
    db.prepare(EVENTS),
    db.prepare(UNUSUAL),
    db.prepare(CHILD_MOVES),
    db.prepare(`SELECT id, member_id AS memberId, year, refund,
        (SELECT json_group_array(json_object('description', description,
            'year', year, 'spent', spent, 'percent', percent,
            'installment', installment, 'installments', installments)
            ORDER BY position)
          FROM tax_rates WHERE return_id = r.id) AS rates
      FROM tax_returns r ORDER BY year DESC`),
    db.prepare(TRANSFER_HINTS),
  ])) as unknown as [
    D1Result<Member>,
    D1Result<Account>,
    D1Result<Category>,
    D1Result<Rule>,
    D1Result<Recurring>,
    D1Result<Suggestion>,
    D1Result<Budget>,
    D1Result<AccountImport>,
    D1Result<{ year: number }>,
    D1Result<EventTotal>,
    D1Result<Transaction>,
    D1Result<Transaction>,
    D1Result<Omit<TaxReturn, 'rates'> & { rates: string }>,
    D1Result<Bootstrap['transferHints']>,
  ];
  // Un addebito vecchio può non essere collegato alla sua scadenza.
  const known = recurring.results.flatMap((row) => matchKeys(row.matchText));
  return {
    members: members.results.map((row) => flags(row, 'child')),
    accounts: accounts.results.map((row) => ({
      ...flags(row, 'archived', 'child'),
      inChildName: row.inChildName === null ? null : Boolean(row.inChildName),
    })),
    categories: categories.results.map((row) =>
      flags(row, 'excluded', 'income'),
    ),
    rules: rules.results,
    recurring: recurring.results.map((row) => flags(row, 'active', 'variable')),
    suggestions: suggestions.results.map((row) => flags(row, 'variable')),
    events: events.results,
    unusual: unusual.results
      .filter((row) => {
        const merchant = merchantKey(row.description);
        return !known.some((key) => merchant.includes(key));
      })
      .map((row) => flags(row, 'excluded', 'imported', 'synced')),
    childMoves: childMoves.results.map((row) =>
      flags(row, 'excluded', 'imported', 'synced'),
    ),
    transferHints: transferHints.results[0] ?? { count: 0, latest: null },
    budgets: budgets.results,
    taxReturns: taxReturns.results.map((row) => ({
      ...row,
      rates: JSON.parse(row.rates) as TaxReturn['rates'],
    })),
    imports: imports.results,
    years: years.results.map((row) => row.year),
    canScan: Boolean(env.AI),
    automation: await automationState(env, me),
  };
}

export const api = new Hono<ApiEnv>();

api.use(async (c, next) => {
  if (c.req.method !== 'GET') {
    // Il cookie di Access viaggia da solo: si accettano solo richieste
    // partite da questa stessa app.
    if (c.req.header('Origin') !== new URL(c.req.url).origin)
      fail(403, 'Richiesta proveniente da un altro sito.');
    if (
      c.req.method !== 'DELETE' &&
      c.req.header('Content-Type')?.split(';')[0] !== 'application/json'
    )
      fail(415, 'Il contenuto deve essere JSON.');
  }
  c.set('me', await memberFor(c.env, c.get('email')));
  await next();
  c.header('Cache-Control', 'no-store');
});

api.get('/bootstrap', async (c) =>
  c.json({
    me: c.get('me'),
    ...(await readState(c.env, c.get('me'))),
  } satisfies Bootstrap),
);

// Ognuno può cambiare solo il proprio profilo; l'email arriva da Access.
api.put('/me', async (c) => {
  const { name, birthDate, home } = await input(c, memberInput);
  const me = c.get('me');
  // Solo se cambia: chi ha già un doppione deve poter salvare il resto.
  if (name.toLowerCase() !== me.name.toLowerCase())
    await checkName(c.env.DB, name, me.id);
  await run(
    c.env.DB.prepare(
      `UPDATE members SET name = ?1, home = ifnull(?2, home),
          birth_date = iif(?3, ?4, birth_date)
        WHERE id = ?5`,
    ).bind(
      name,
      home ?? null,
      Number(birthDate !== undefined),
      birthDate ?? null,
      me.id,
    ),
  );
  return c.body(null, 204);
});

// L'indirizzo del dispositivo sta nel corpo: chi lo conosce può scrivergli.
api.post('/push/state', async (c) => {
  const { endpoint } = await input(c, pushStateInput);
  return c.json(
    (await pushState(c.env.DB, c.get('me').id, endpoint)) satisfies PushState,
  );
});
api.put('/push/device', async (c) => {
  const value = await input(c, pushDeviceInput);
  const { origin } = new URL(c.req.url);
  await saveDevice(c.env.DB, c.get('me').id, origin, value);
  return c.body(null, 204);
});
api.post('/push/remove', async (c) => {
  const { endpoint } = await input(c, pushEndpointInput);
  await removeDevice(c.env.DB, c.get('me').id, endpoint);
  return c.body(null, 204);
});
api.post('/push/test', async (c) => {
  const { endpoint } = await input(c, pushEndpointInput);
  const result = await sendTest(c.env.DB, c.get('me').id, endpoint);
  if (result === 'gone')
    fail(409, 'Le notifiche non sono più attive: attivale di nuovo.');
  if (result === 'failed')
    fail(502, 'La notifica non è partita. Riprova tra poco.');
  return c.body(null, 204);
});

/** Intesta alla persona i conti indicati, e toglie gli altri che aveva. */
const assignAccounts = (db: D1Database, id: string, accountIds: string[]) =>
  db
    .prepare(
      `UPDATE accounts
        SET owner_id = iif(id IN (SELECT value FROM json_each(?2)), ?1, NULL)
        WHERE owner_id = ?1 OR id IN (SELECT value FROM json_each(?2))`,
    )
    .bind(id, JSON.stringify(accountIds));

/** Solo chi non è ancora entrato si può modificare o togliere da qui. */
async function checkHolder(db: D1Database, id: string) {
  const row = await db
    .prepare(`SELECT 1 FROM members WHERE id = ? AND ${IS_HOLDER}`)
    .bind(id)
    .first();
  if (!row) missing();
}
/** Chi è già entrato con questa email; rifiuta quelle promesse ad altri. */
async function memberWith(db: D1Database, email: string | null, id = '') {
  if (!email) return undefined;
  const row = await db
    .prepare(
      `SELECT id, ${IS_HOLDER} AS holder FROM members
        WHERE email IN (?1, ?2) AND id <> ?3`,
    )
    .bind(email, HOLDER + email, id)
    .first<{ id: string; holder: number }>();
  if (row?.holder) fail(409, 'Questa email è già di un’altra persona.');
  return row?.id;
}
/** Negli elenchi e nel CSV la persona si riconosce dal nome. */
async function checkName(db: D1Database, name: string, id = '') {
  const row = await db
    .prepare('SELECT 1 FROM members WHERE lower(name) = lower(?) AND id <> ?')
    .bind(name, id)
    .first();
  if (row) fail(409, 'Esiste già una persona con questo nome.');
}

/** Cloudflare irraggiungibile o policy sbagliata: il messaggio arriva a chi usa Cash. */
async function policyCall<T>(action: () => Promise<T>): Promise<T> {
  try {
    return await action();
  } catch (cause) {
    if (cause instanceof AccessPolicyError) return fail(502, cause.message);
    throw cause;
  }
}
/** Un'email che sparisce da Famiglia non deve poter più entrare. */
async function releaseEmail(c: C, id: string, next: string | null) {
  if (!managesAccess(c.env)) return;
  const old = await c.env.DB.prepare(
    `SELECT pendingEmail FROM (SELECT ${MEMBER_COLUMNS} FROM members WHERE id = ?)`,
  )
    .bind(id)
    .first<string | null>('pendingEmail');
  if (!old || old === next) return;
  if (!(await policyCall(() => allowedEmails(c.env))).includes(old)) return;
  checkAdmin(c);
  await policyCall(() => setAllowed(c.env, old, false));
}
function checkAdmin(c: C) {
  if (!managesAccess(c.env))
    fail(409, 'Cash non è collegato a Cloudflare Access.');
  if (!isAdmin(c.env, c.get('me').email))
    fail(403, 'Solo chi amministra Cash può decidere gli accessi.');
}
/** La persona a cui cambiare l'accesso, se l'indirizzo è quello confermato. */
async function accessTarget(c: C) {
  checkAdmin(c);
  const { email } = await input(c, accessInput);
  const row = await c.env.DB.prepare(
    `SELECT id, coalesce(email, pendingEmail) AS email
      FROM (SELECT ${MEMBER_COLUMNS} FROM members WHERE id = ?)`,
  )
    .bind(c.req.param('id'))
    .first<{ id: string; email: string | null }>();
  if (!row) return missing();
  if (!row.email || row.email !== email)
    return fail(409, 'L’indirizzo è cambiato. Ricarica la pagina.');
  if (isAdmin(c.env, row.email))
    return fail(
      409,
      'Chi amministra Cash si aggiunge e si toglie su Cloudflare.',
    );
  return { id: row.id, email: row.email };
}
const setBlocked = (db: D1Database, id: string, blocked: boolean) =>
  db
    .prepare('UPDATE members SET blocked = ? WHERE id = ?')
    .bind(Number(blocked), id)
    .run();

api.get('/access', async (c) => {
  const ready = managesAccess(c.env);
  const admin = ready && isAdmin(c.env, c.get('me').email);
  const state: AccessState = { ready, admin, members: {} };
  if (!admin) return c.json(state);
  const allowed = await policyCall(() => allowedEmails(c.env));
  const { results } = await c.env.DB.prepare(
    `SELECT ${MEMBER_COLUMNS}, blocked FROM members`,
  ).all<Member & { blocked: number }>();
  for (const { id, email, pendingEmail, blocked } of results) {
    const address = email ?? pendingEmail;
    if (!address || isAdmin(c.env, address)) continue;
    // Chi è già entrato può essere ammesso da un'altra policy.
    state.members[id] =
      !blocked && (email || allowed.includes(address)) ? 'allowed' : 'denied';
  }
  return c.json(state);
});
api.put('/members/:id/access', async (c) => {
  const { id, email } = await accessTarget(c);
  await policyCall(() => setAllowed(c.env, email, true));
  await setBlocked(c.env.DB, id, false);
  return c.body(null, 204);
});
// Un POST, perché porta l'indirizzo confermato.
api.post('/members/:id/access/revoke', async (c) => {
  const { id, email } = await accessTarget(c);
  // Prima Cash, che vale subito anche se Cloudflare non risponde.
  await setBlocked(c.env.DB, id, true);
  try {
    await setAllowed(c.env, email, false);
  } catch (cause) {
    if (!(cause instanceof AccessPolicyError)) throw cause;
    fail(
      502,
      'Cash non la fa più entrare, ma Cloudflare non ha aggiornato l’elenco: togli l’indirizzo anche lì.',
    );
  }
  return c.body(null, 204);
});

api.post('/members', async (c) => {
  const { name, email, child, birthDate, accountIds } = await input(
    c,
    holderInput,
  );
  const db = c.env.DB;
  await checkName(db, name);
  if (await memberWith(db, email))
    fail(409, 'Chi usa questa email è già in Famiglia.');
  const id = crypto.randomUUID();
  await db.batch([
    db
      .prepare(
        `INSERT INTO members (id, email, name, child, birth_date)
          VALUES (?, ?, ?, ?, ?)`,
      )
      .bind(
        id,
        HOLDER + (email ?? id),
        name,
        Number(child ?? false),
        birthDate ?? null,
      ),
    assignAccounts(db, id, accountIds),
  ]);
  return c.json({ id }, 201);
});
api.put('/members/:id', async (c) => {
  const { name, email, merge, child, birthDate, accountIds } = await input(
    c,
    holderInput,
  );
  const db = c.env.DB;
  const id = c.req.param('id');
  await checkHolder(db, id);
  const existing = await memberWith(db, email, id);
  if (existing) {
    if (!merge)
      fail(409, 'Chi usa questa email è già in Famiglia: conferma l’unione.');
    await releaseEmail(c, id, email);
    // È entrata prima che si indicasse l'email: le due voci diventano una.
    await db.batch([
      assignAccounts(db, id, accountIds),
      ...[
        'UPDATE accounts SET owner_id = ?1 WHERE owner_id = ?2',
        'UPDATE transactions SET paid_by = ?1 WHERE paid_by = ?2',
        'UPDATE recurring SET paid_by = ?1 WHERE paid_by = ?2',
        'UPDATE paypal_receipts SET member_id = ?1 WHERE member_id = ?2',
        'UPDATE OR IGNORE tax_returns SET member_id = ?1 WHERE member_id = ?2',
        "UPDATE members SET home = 'di:' || ?1 WHERE home = 'di:' || ?2",
      ].map((sql) => db.prepare(sql).bind(existing, id)),
      // Se lo stesso anno c'è per tutt'e due, resta quello di chi è entrata.
      db.prepare('DELETE FROM tax_returns WHERE member_id = ?').bind(id),
      // Quella scritta da lei vale più di quella indicata da altri.
      db
        .prepare(
          'UPDATE members SET birth_date = ifnull(birth_date, ?1) WHERE id = ?2',
        )
        .bind(birthDate ?? null, existing),
      db.prepare('DELETE FROM members WHERE id = ?').bind(id),
    ]);
    return c.body(null, 204);
  }
  await checkName(db, name, id);
  await releaseEmail(c, id, email);
  await db.batch([
    db
      .prepare(
        `UPDATE members SET name = ?1, email = ?2, child = ifnull(?3, child),
            birth_date = iif(?5, ?6, birth_date)
          WHERE id = ?4`,
      )
      .bind(
        name,
        HOLDER + (email ?? id),
        // Chi entrerà con un'email non è più un figlio da gestire.
        email ? 0 : child === undefined ? null : Number(child),
        id,
        Number(birthDate !== undefined),
        birthDate ?? null,
      ),
    assignAccounts(db, id, accountIds),
  ]);
  return c.body(null, 204);
});
/** I suoi conti tornano di tutta la famiglia; con movimenti o scadenze non si elimina. */
api.delete('/members/:id', async (c) => {
  const db = c.env.DB;
  const id = c.req.param('id');
  await checkHolder(db, id);
  await releaseEmail(c, id, null);
  await db.batch([
    assignAccounts(db, id, []),
    db.prepare('DELETE FROM members WHERE id = ?').bind(id),
  ]);
  return c.body(null, 204);
});

/** La colonna `bank` ammette solo tre banche: le altre stanno in `bank_name`. */
const bankColumns = (bank: string | null): [string | null, string | null] =>
  bank === null || (BANKS as readonly string[]).includes(bank)
    ? [bank, null]
    : [null, bank];
const debitAccount = ({
  kind,
  debitAccountId,
}: Pick<z.infer<typeof accountInput>, 'kind' | 'debitAccountId'>) =>
  kind === 'card' || kind === 'loan' ? debitAccountId : null;

/**
 * Il valore scritto a mano in un investimento entra nello storico. Quello di un
 * titolo quotato no: lo decide la Borsa alla prossima lettura.
 */
/**
 * Ricalcoli che seguono un salvataggio già riuscito. Se uno non riesce si
 * registra e basta: lo rifà il prossimo salvataggio o il lavoro del mattino.
 * Rispondere «errore» farebbe ripetere alla persona una cosa già salvata.
 */
async function afterChange(
  ...steps: (() => Promise<unknown>)[]
): Promise<void> {
  for (const step of steps)
    try {
      await step();
    } catch (cause) {
      console.error('Ricalcolo non riuscito', cause);
    }
}
/** `null`: non indicato. */
const flag = (value: boolean | null | undefined) =>
  value == null ? null : Number(value);
const saveValue = (db: D1Database, id: string) =>
  db
    .prepare(
      `INSERT INTO account_values (account_id, date, amount, source)
        SELECT id, ?1, opening_balance, 'manual' FROM accounts
        WHERE id = ?2 AND kind = 'investment'
          AND (isin IS NULL OR nominal IS NULL)
        ON CONFLICT (account_id, date) DO UPDATE SET
          amount = excluded.amount, price = NULL, source = excluded.source`,
    )
    .bind(romeDate(), id)
    .run();

api.post('/accounts', async (c) => {
  const value = await input(c, accountInput);
  const id = crypto.randomUUID();
  await c.env.DB.prepare(
    `INSERT INTO accounts
      (id, name, kind, bank, bank_name, owner_id, opening_balance, archived,
        isin, nominal, debit_account_id, in_child_name, position)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?,
        -- In fondo, se i conti sono già stati riordinati.
        (SELECT ifnull(max(position) + (max(position) > 0), 0) FROM accounts))`,
  )
    .bind(
      id,
      value.name,
      value.kind,
      ...bankColumns(value.bank),
      value.ownerId,
      value.openingBalance,
      Number(value.archived),
      value.isin,
      value.nominal,
      debitAccount(value),
      flag(value.inChildName),
    )
    .run();
  await saveValue(c.env.DB, id);
  await afterChange(() => settleFamily(c.env.DB));
  return c.json({ id }, 201);
});
api.put('/accounts/order', async (c) => {
  const { ids } = await input(c, accountOrderInput);
  await run(
    c.env.DB.prepare(
      `UPDATE accounts SET position = item.key + 1
        FROM json_each(?) AS item WHERE item.value = accounts.id`,
    ).bind(JSON.stringify(ids)),
  );
  return c.body(null, 204);
});
api.put('/accounts/:id', async (c) => {
  const value = await input(c, accountUpdateInput);
  await run(
    c.env.DB.prepare(
      // Il saldo di partenza si ricava qui, dai movimenti di adesso: il browser
      // può averne di vecchi. Senza un saldo nuovo, resta com'è.
      `UPDATE accounts SET name = ?, kind = ?, bank = ?, bank_name = ?,
        owner_id = ?,
        opening_balance = iif(?6 IS NULL, opening_balance, ?6 - (
          SELECT ifnull(sum(amount), 0) FROM transactions
          WHERE account_id = accounts.id)),
        archived = ?, isin = ?, nominal = ?,
        debit_account_id = ?,
        in_child_name = iif(?, ?, in_child_name) WHERE id = ?`,
    ).bind(
      value.name,
      value.kind,
      ...bankColumns(value.bank),
      value.ownerId,
      value.balance ?? null,
      Number(value.archived),
      value.isin,
      value.nominal,
      debitAccount(value),
      Number(value.inChildName !== undefined),
      flag(value.inChildName),
      c.req.param('id'),
    ),
  );
  await saveValue(c.env.DB, c.req.param('id'));
  // Una carta appena abbinata al suo conto sistema anche gli addebiti passati.
  await afterChange(() => settleFamily(c.env.DB));
  return c.body(null, 204);
});
api.delete('/accounts/:id', async (c) => {
  await run(
    c.env.DB.prepare('DELETE FROM accounts WHERE id = ?').bind(
      c.req.param('id'),
    ),
  );
  return c.body(null, 204);
});

/** Il conto deve essere un investimento; dice anche se è un titolo quotato. */
async function investment(db: D1Database, id: string) {
  const row = await db
    .prepare(
      `SELECT nominal, isin IS NOT NULL AND nominal IS NOT NULL AS quoted
        FROM accounts WHERE id = ? AND kind = 'investment'`,
    )
    .bind(id)
    .first<{ nominal: number | null; quoted: number }>();
  return row ?? missing();
}
api.put('/accounts/:id/investment', async (c) => {
  const { purchases, incomeMatch } = await input(c, investmentInput);
  const db = c.env.DB;
  const id = c.req.param('id');
  await investment(db, id);
  await db.batch([
    db
      .prepare('UPDATE accounts SET income_match = ? WHERE id = ?')
      .bind(incomeMatch, id),
    db
      .prepare('DELETE FROM investment_purchases WHERE account_id = ?')
      .bind(id),
    db
      .prepare(
        `INSERT INTO investment_purchases (id, account_id, date, nominal, amount)
          SELECT value ->> 'id', ?1, value ->> 'date', value ->> 'nominal',
            value ->> 'amount' FROM json_each(?2)`,
      )
      .bind(
        id,
        JSON.stringify(
          purchases.map((item) => ({ ...item, id: crypto.randomUUID() })),
        ),
      ),
  ]);
  return c.body(null, 204);
});
/** Sostituisce i valori ricostruiti; quelli letti o scritti quel giorno restano. */
api.put('/accounts/:id/past-values', async (c) => {
  const { rows } = await input(c, pastValuesInput);
  const db = c.env.DB;
  const id = c.req.param('id');
  const { quoted } = await investment(db, id);
  const today = romeDate();
  if (rows.some((item) => item.date > today))
    fail(400, 'Un valore passato non può avere una data futura.');
  if (quoted && rows.some((item) => item.value >= 1000))
    fail(400, 'Scrivi il prezzo per 100 € di nominale, non il valore in euro.');
  await db.batch([
    db
      .prepare(
        "DELETE FROM account_values WHERE account_id = ? AND source = 'past'",
      )
      .bind(id),
    quoted
      ? // Il nominale di allora: quello di oggi senza gli acquisti successivi.
        db
          .prepare(
            `INSERT INTO account_values (account_id, date, amount, price, source)
              SELECT a.id, r.value ->> 'date',
                CAST(round((a.nominal - ifnull((SELECT sum(p.nominal)
                  FROM investment_purchases p WHERE p.account_id = a.id
                    AND p.date > r.value ->> 'date'), 0))
                  * (r.value ->> 'value') / 100.0) AS INTEGER),
                CAST(r.value ->> 'value' AS REAL), 'past'
              FROM json_each(?2) r JOIN accounts a ON a.id = ?1
              WHERE true ON CONFLICT DO NOTHING`,
          )
          .bind(id, JSON.stringify(rows))
      : db
          .prepare(
            `INSERT INTO account_values (account_id, date, amount, source)
              SELECT ?1, r.value ->> 'date',
                CAST(round((r.value ->> 'value') * 100) AS INTEGER)
                  - (SELECT ifnull(sum(amount), 0) FROM transactions
                    WHERE account_id = ?1 AND date <= r.value ->> 'date'),
                'past'
              FROM json_each(?2) r WHERE true ON CONFLICT DO NOTHING`,
          )
          .bind(id, JSON.stringify(rows)),
  ]);
  return c.body(null, 204);
});

/** La storia di tutti i conti: si legge solo nella sezione Patrimonio. */
api.get('/wealth', async (c) => {
  const db = c.env.DB;
  const [values, purchases, coupons, moves, created] = (await db.batch([
    db.prepare(`SELECT account_id AS accountId, date, amount, price, source
      FROM account_values ORDER BY date`),
    db.prepare(`SELECT account_id AS accountId, date, nominal, amount
      FROM investment_purchases ORDER BY date IS NULL, date`),
    db.prepare(`SELECT account_id AS accountId, date, amount,
        description || ' ' || notes AS text
      FROM transactions WHERE amount > 0 AND transfer_id IS NULL
        AND (description || ' ' || notes LIKE '%cedol%'
          OR description || ' ' || notes LIKE '%dividend%'
          OR description || ' ' || notes LIKE '%provent%')
      ORDER BY date`),
    db.prepare(`SELECT account_id AS accountId, date, sum(amount) AS amount,
        sum(iif(transfer_id IS NULL, 0, amount)) AS transferred
      FROM transactions GROUP BY account_id, date ORDER BY date`),
    db.prepare('SELECT id, date(created_at) AS date FROM accounts'),
  ])) as unknown as [
    D1Result<Wealth['values'][number]>,
    D1Result<Wealth['purchases'][number]>,
    D1Result<Wealth['coupons'][number]>,
    D1Result<Wealth['moves'][number]>,
    D1Result<{ id: string; date: string }>,
  ];
  return c.json({
    values: values.results,
    purchases: purchases.results,
    coupons: coupons.results,
    moves: moves.results,
    created: Object.fromEntries(
      created.results.map((row) => [row.id, row.date]),
    ),
  } satisfies Wealth);
});

/** Le categorie hanno due livelli: principale e sottocategoria. */
async function checkParent(db: D1Database, parentId: string, id?: string) {
  const parent = await db
    .prepare(
      `SELECT parent_id AS parentId,
        EXISTS (SELECT 1 FROM categories WHERE parent_id = ?2) AS hasChildren
        FROM categories WHERE id = ?1`,
    )
    .bind(parentId, id ?? '')
    .first<{ parentId: string | null; hasChildren: number }>();
  if (!parent) missing();
  if (parent!.parentId || parentId === id || parent!.hasChildren)
    fail(409, 'Le categorie possono avere un solo livello di sottocategorie.');
}
api.post('/categories', async (c) => {
  const value = await input(c, categoryInput);
  if (value.parentId) await checkParent(c.env.DB, value.parentId);
  const id = crypto.randomUUID();
  await c.env.DB.prepare(
    // Una sottocategoria segue la principale: il suo tipo non conta.
    `INSERT INTO categories (id, name, parent_id, icon, excluded, income)
      VALUES (?, ?, ?, ?, ?, ?)`,
  )
    .bind(
      id,
      value.name,
      value.parentId,
      value.icon,
      Number(value.excluded),
      Number(!value.parentId && (value.income ?? false)),
    )
    .run();
  return c.json({ id }, 201);
});
api.put('/categories/:id', async (c) => {
  const value = await input(c, categoryInput);
  const id = c.req.param('id');
  if (value.parentId) await checkParent(c.env.DB, value.parentId, id);
  await run(
    c.env.DB.prepare(
      `UPDATE categories SET name = ?1, parent_id = ?2, icon = ?3,
          excluded = ?4, income = iif(?2 IS NULL, ifnull(?5, income), 0)
        WHERE id = ?6`,
    ).bind(
      value.name,
      value.parentId,
      value.icon,
      Number(value.excluded),
      value.income === undefined ? null : Number(value.income),
      id,
    ),
  );
  return c.body(null, 204);
});
api.delete('/categories/:id', async (c) => {
  await run(
    c.env.DB.prepare('DELETE FROM categories WHERE id = ?').bind(
      c.req.param('id'),
    ),
  );
  return c.body(null, 204);
});

/** Una regola nuova vale anche per i movimenti ancora senza categoria. */
api.post('/rules', async (c) => {
  const value = await input(c, ruleInput);
  const db = c.env.DB;
  const { results } = await db
    .prepare(
      `SELECT id, description FROM transactions
        WHERE category_id IS NULL AND transfer_id IS NULL`,
    )
    .all<{ id: string; description: string }>();
  const matching = results
    .filter((item) => matchRule(item.description, [value]))
    .map((item) => item.id);
  const id = crypto.randomUUID();
  await db.batch([
    db
      .prepare(
        'INSERT INTO category_rules (id, match_text, category_id) VALUES (?, ?, ?)',
      )
      .bind(id, value.matchText, value.categoryId),
    db
      .prepare(
        `UPDATE transactions SET category_id = ?1, updated_at = datetime('now')
          WHERE category_id IS NULL
            AND id IN (SELECT value FROM json_each(?2))`,
      )
      .bind(value.categoryId, JSON.stringify(matching)),
  ]);
  return c.json({ id, applied: matching.length }, 201);
});
api.delete('/rules/:id', async (c) => {
  await run(
    c.env.DB.prepare('DELETE FROM category_rules WHERE id = ?').bind(
      c.req.param('id'),
    ),
  );
  return c.body(null, 204);
});

api.get('/transactions', async (c) => {
  const from = c.req.query('from') ?? '';
  const to = c.req.query('to') ?? '';
  if (!isIsoDate(from) || !isIsoDate(to)) fail(400, 'Periodo non valido.');
  const { results } = await c.env.DB.prepare(
    `SELECT ${TRANSACTION_COLUMNS} FROM transactions
      WHERE date BETWEEN ? AND ?
      ORDER BY date DESC, time DESC, created_at DESC, id`,
  )
    .bind(from, to)
    .all<Transaction>();
  return c.json(
    results.map((row) => flags(row, 'excluded', 'imported', 'synced')),
  );
});
/** Il movimento vero con questo importo, se c'è già e non è in un trasferimento. */
const realTwin = (
  db: D1Database,
  value: { accountId: string; amount: number; date: string },
  days: number,
) =>
  db
    .prepare(
      `SELECT id, date FROM transactions
        WHERE account_id = ?1 AND amount = ?2 AND transfer_id IS NULL
          AND (bank_ref IS NOT NULL OR import_key IS NOT NULL)
          AND abs(julianday(date) - julianday(?3)) <= ?4
        ORDER BY abs(julianday(date) - julianday(?3)) LIMIT 1`,
    )
    .bind(value.accountId, value.amount, value.date, days)
    .first<{ id: string; date: string }>();
/** Su un conto collegato la spesa arriva da sola: a mano sarebbe un doppione. */
async function refuseTwin(
  db: D1Database,
  value: { accountId: string; amount: number; date: string },
) {
  const linked = await db
    .prepare('SELECT 1 FROM bank_login_accounts WHERE account_id = ?')
    .bind(value.accountId)
    .first();
  const twin = linked && (await realTwin(db, value, 3));
  if (twin)
    fail(
      409,
      `La banca ha già portato un movimento con questo importo, del ${twin.date.split('-').reverse().join('/')}. Se è un altro, arriverà da solo.`,
    );
}
/**
 * Mutui e investimenti non sono soldi da spendere: un movimento scritto a mano
 * ne cambia il saldo, ma non è un'entrata né un'uscita della famiglia.
 */
const ASIDE = "kind IN ('loan', 'investment')";
const isAside = async (db: D1Database, accountId: string) =>
  Boolean(
    await db
      .prepare(`SELECT 1 FROM accounts WHERE id = ? AND ${ASIDE}`)
      .bind(accountId)
      .first(),
  );
const ALREADY_SAVED =
  'Era già stato salvato, prima delle ultime modifiche. Ricarica la pagina e correggilo da Movimenti.';
/**
 * Vero se questo id c'è già con gli stessi dati: il primo salvataggio era
 * riuscito e si è persa solo la risposta. Con dati diversi si dice, così una
 * correzione fatta fra i due tentativi non sparisce in silenzio.
 */
async function alreadySaved(
  db: D1Database,
  id: string,
  createdBy: string,
  row: Partial<Transaction>,
): Promise<boolean> {
  const saved = await db
    .prepare(`SELECT ${TRANSACTION_COLUMNS} FROM transactions WHERE id = ?`)
    .bind(id)
    .first<Transaction>();
  if (!saved) return false;
  const found = flags(saved, 'excluded');
  const same =
    found.createdBy === createdBy &&
    (Object.keys(row) as (keyof Transaction)[]).every(
      (key) => found[key] === row[key],
    );
  return same || fail(409, ALREADY_SAVED);
}
api.post('/transactions', async (c) => {
  const value = await input(c, transactionCreateInput);
  const db = c.env.DB;
  const me = c.get('me').id;
  const id = value.id ?? crypto.randomUUID();
  const row = {
    date: value.date,
    description: value.description,
    amount: value.amount,
    accountId: value.accountId,
    categoryId: value.categoryId,
    paidBy: value.paidBy,
    notes: value.notes,
    // Per contarlo lo stesso, dopo si riapre e si toglie l'esclusione.
    excluded: value.excluded || (await isAside(db, value.accountId)),
    exceptional: value.exceptional ?? null,
    event: value.exceptional ? (value.event ?? null) : null,
    childUse: value.childUse ?? null,
  };
  // Prima del controllo sul doppione: la banca può averlo già riconosciuto.
  if (value.id && (await alreadySaved(db, id, me, row)))
    return c.json({ id }, 201);
  await refuseTwin(db, value);
  const { meta } = await db
    .prepare(
      `INSERT INTO transactions (id, date, description, amount, account_id,
          category_id, paid_by, notes, excluded, exceptional, event, child_use,
          created_by)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT (id) DO NOTHING`,
    )
    .bind(
      id,
      row.date,
      row.description,
      row.amount,
      row.accountId,
      row.categoryId,
      row.paidBy,
      row.notes,
      Number(row.excluded),
      row.exceptional,
      row.event,
      row.childUse,
      me,
    )
    .run();
  // Due richieste uguali insieme: vale la prima, e la seconda lo conferma.
  if (!meta.changes && !(await alreadySaved(db, id, me, row)))
    fail(409, ALREADY_SAVED);
  return c.json({ id }, 201);
});
api.post('/receipts/scan', async (c) => {
  const { image } = await input(c, receiptInput);
  if (!c.env.AI) return missing();
  return c.json(
    (await scanReceipt(c.env.AI, image, romeDate())) ??
      fail(502, 'Ora non riesco a leggere le foto. Scrivi la spesa a mano.'),
  );
});
// Lo stesso anno caricato di nuovo prende il posto di quello di prima.
api.put('/tax-returns', async (c) => {
  const { memberId, year, refund, rates } = await input(c, taxReturnInput);
  const db = c.env.DB;
  const key = [memberId, year] as const;
  const RETURN =
    '(SELECT id FROM tax_returns WHERE member_id = ?1 AND year = ?2)';
  await db.batch([
    db
      .prepare(
        `INSERT INTO tax_returns (id, member_id, year, refund, created_by)
          VALUES (?3, ?1, ?2, ?4, ?5)
          ON CONFLICT (member_id, year) DO UPDATE SET refund = excluded.refund`,
      )
      .bind(...key, crypto.randomUUID(), refund, c.get('me').id),
    db
      .prepare(`DELETE FROM tax_rates WHERE return_id = ${RETURN}`)
      .bind(...key),
    ...rates.map((rate, position) =>
      db
        .prepare(
          `INSERT INTO tax_rates (id, return_id, position, description, year,
              spent, percent, installment, installments)
            VALUES (?3, ${RETURN}, ?4, ?5, ?6, ?7, ?8, ?9, ?10)`,
        )
        .bind(
          ...key,
          crypto.randomUUID(),
          position,
          rate.description,
          rate.year,
          rate.spent,
          rate.percent,
          rate.installment,
          rate.installments,
        ),
    ),
  ]);
  return c.body(null, 204);
});
api.delete('/tax-returns/:id', async (c) => {
  await run(
    c.env.DB.prepare('DELETE FROM tax_returns WHERE id = ?').bind(
      c.req.param('id'),
    ),
  );
  return c.body(null, 204);
});
api.post('/tax-returns/scan', async (c) => {
  const { images } = await input(c, taxScanInput);
  if (!c.env.AI) return missing();
  return c.json(
    (await scanTaxForm(c.env.AI, images)) ??
      fail(502, 'Ora non riesco a leggere le foto. Riprova o carica il PDF.'),
  );
});
api.put('/transactions/:id', async (c) => {
  const value = await input(c, transactionInput);
  const { meta } = await c.env.DB.prepare(
    // I due lati di un trasferimento restano opposti: importo e conto si
    // cambiano solo dopo averlo scollegato.
    `UPDATE transactions SET date = ?1, description = ?2, amount = ?3,
        account_id = ?4, category_id = ?5, paid_by = ?6, notes = ?7,
        excluded = ?8, updated_at = datetime('now'),
        exceptional = iif(?10, ?11, exceptional),
        event = iif(?10, ?12, event),
        child_use = iif(?13, ?14, child_use)
      WHERE id = ?9 AND (amount = ?3 AND account_id = ?4
        OR transfer_id IS NULL AND NOT (bank_ref IS NOT NULL AND ${LINKED}))`,
  )
    .bind(
      value.date,
      value.description,
      value.amount,
      value.accountId,
      value.categoryId,
      value.paidBy,
      value.notes,
      Number(value.excluded),
      c.req.param('id'),
      Number(value.exceptional !== undefined),
      value.exceptional ?? null,
      value.exceptional ? (value.event ?? null) : null,
      Number(value.childUse !== undefined),
      value.childUse ?? null,
    )
    .run();
  if (!meta.changes) {
    const row = await transaction(c.env.DB, c.req.param('id'));
    fail(
      409,
      row.synced
        ? 'Importo e conto arrivano dalla banca e non si cambiano.'
        : 'Scollega il trasferimento prima di cambiare importo o conto.',
    );
  }
  return c.body(null, 204);
});

/**
 * Elimina i movimenti. L'altro lato di un trasferimento va eliminato con loro
 * se è stato inserito a mano; se viene da un estratto conto resta, scollegato.
 */
const deletion = (db: D1Database, ids: string) => {
  const linked = `SELECT transfer_id FROM transactions
    WHERE transfer_id IS NOT NULL AND id IN (SELECT value FROM json_each(?1))`;
  return [
    db
      .prepare(
        `UPDATE transactions SET transfer_id = NULL, updated_at = datetime('now')
          WHERE (import_key IS NOT NULL OR bank_ref IS NOT NULL)
            AND transfer_id IN (${linked})
            AND id NOT IN (SELECT value FROM json_each(?1))`,
      )
      .bind(ids),
    db
      .prepare(`DELETE FROM transactions WHERE transfer_id IN (${linked})`)
      .bind(ids),
    db
      .prepare(
        'DELETE FROM transactions WHERE id IN (SELECT value FROM json_each(?1))',
      )
      .bind(ids),
  ];
};
api.post('/transactions/bulk', async (c) => {
  const value = await input(c, bulkInput);
  const db = c.env.DB;
  const ids = JSON.stringify(value.ids);
  if (value.action === 'delete') {
    const synced = await db
      .prepare(
        `SELECT count(*) AS count FROM transactions
          WHERE id IN (SELECT value FROM json_each(?))
            AND bank_ref IS NOT NULL AND ${LINKED}`,
      )
      .bind(ids)
      .first<number>('count');
    if (synced)
      fail(
        409,
        synced === 1 && value.ids.length === 1
          ? 'Il movimento arriva dalla banca: eliminato, tornerebbe. Se non deve contare, escludilo dai totali.'
          : `${synced} dei movimenti scelti arrivano dalla banca: eliminati, tornerebbero. Se non devono contare, escludili dai totali.`,
      );
    await db.batch(deletion(db, ids));
  } else if (value.action === 'exceptional') {
    await db
      .prepare(
        `UPDATE transactions SET exceptional = iif(?1, abs(amount), 0),
            event = iif(?1, ?2, NULL), updated_at = datetime('now'),
            notes = CASE WHEN ?4 = '' THEN notes WHEN notes = '' THEN ?4
              ELSE substr(?4 || '. ' || notes, 1, 1000) END
          WHERE transfer_id IS NULL
            AND id IN (SELECT value FROM json_each(?3))`,
      )
      .bind(Number(value.exceptional), value.event, ids, value.notes ?? '')
      .run();
    await afterChange(() => updateRecurring(db, romeDate()));
  } else if (value.action === 'childUse') {
    await db
      .prepare(
        `UPDATE transactions SET child_use = ?1, updated_at = datetime('now')
          WHERE id IN (SELECT value FROM json_each(?2))
            AND account_id IN (${CHILD_ACCOUNTS})`,
      )
      .bind(value.childUse, ids)
      .run();
  } else {
    const [column, next] =
      value.action === 'category'
        ? ['category_id', value.categoryId]
        : value.action === 'paidBy'
          ? ['paid_by', value.paidBy]
          : ['excluded', Number(value.excluded)];
    await db
      .prepare(
        `UPDATE transactions SET ${column} = ?1, updated_at = datetime('now')
          WHERE id IN (SELECT value FROM json_each(?2))`,
      )
      .bind(next, ids)
      .run();
  }
  return c.body(null, 204);
});

/**
 * Scrive un lato del trasferimento, se il suo conto non lo ha già: così un
 * movimento preso da altri un attimo prima non lascia il trasferimento a metà.
 */
const insertSide = (
  db: D1Database,
  side: {
    date: string;
    description: string;
    amount: number;
    accountId: string;
    notes: string;
    paidBy: string | null;
    transferId: string;
    createdBy: string;
  },
) =>
  db
    .prepare(
      `INSERT INTO transactions (id, date, description, amount, account_id,
          notes, paid_by, transfer_id, created_by)
        SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9 WHERE NOT EXISTS (
          SELECT 1 FROM transactions
            WHERE transfer_id = ?8 AND account_id = ?5)`,
    )
    .bind(
      crypto.randomUUID(),
      side.date,
      side.description,
      side.amount,
      side.accountId,
      side.notes,
      side.paidBy,
      side.transferId,
      side.createdBy,
    );

/** Arrivato dalla banca o da un file: non l'ha scritto una persona. */
const REAL = '(import_key IS NOT NULL OR bank_ref IS NOT NULL)';
/** I due lati di un trasferimento, dall'uscita all'entrata. */
const transferSides = async (db: D1Database, transferId: string) =>
  (
    await db
      .prepare(
        `SELECT id, date, description, amount, account_id AS accountId,
            ${REAL} AS real
          FROM transactions WHERE transfer_id = ? ORDER BY amount`,
      )
      .bind(transferId)
      .all<TransferResult['linked'][number] & { real: number }>()
  ).results;

api.post('/transfers', async (c) => {
  const value = await input(c, transferCreateInput);
  const db = c.env.DB;
  const me = c.get('me').id;
  const transferId = value.id ?? crypto.randomUUID();
  const sides = [
    { accountId: value.fromAccountId, amount: -value.amount },
    { accountId: value.toAccountId, amount: value.amount },
  ];
  // Ripetuto dopo una risposta persa: c'è già, non si riscrive.
  let saved = value.id ? await transferSides(db, transferId) : [];
  if (!saved.length) {
    // Un lato già arrivato dalla banca o da un estratto si collega, non si
    // ripete. Ogni lato si scrive solo se il suo conto non lo ha già: vale
    // anche per due richieste uguali arrivate insieme.
    const statements = (
      await Promise.all(
        sides.map(async (side) => {
          const real = await realTwin(db, { ...side, date: value.date }, 5);
          return [
            ...(real ? [claimSide(db, transferId, real.id)] : []),
            insertSide(db, {
              ...side,
              date: value.date,
              description: value.description,
              notes: value.notes,
              paidBy: me,
              createdBy: me,
              transferId,
            }),
          ];
        }),
      )
    ).flat();
    if (value.childUse)
      statements.push(
        db
          .prepare(
            `UPDATE transactions SET child_use = ?
              WHERE transfer_id = ? AND account_id IN (${CHILD_ACCOUNTS})`,
          )
          .bind(value.childUse, transferId),
      );
    await db.batch(statements);
    saved = await transferSides(db, transferId);
  }
  const same =
    saved.length === 2 &&
    sides.every(
      (side, index) =>
        saved[index]!.accountId === side.accountId &&
        saved[index]!.amount === side.amount,
    );
  if (!same) fail(409, ALREADY_SAVED);
  // Chi ha scritto il trasferimento deve sapere che cosa ha preso con sé.
  const result: TransferResult = {
    id: transferId,
    linked: saved
      .filter((side) => side.real)
      .map(({ id, date, description, amount, accountId }) => ({
        id,
        date,
        description,
        amount,
        accountId,
      })),
  };
  return c.json(result, 201);
});
/**
 * «Non è lo stesso movimento»: quello già presente torna com'era e al suo
 * posto il trasferimento riceve un lato scritto a mano. Ripeterlo non cambia
 * nulla, perché il movimento non è più nel trasferimento.
 */
api.post('/transfers/:id/separate', async (c) => {
  const value = await input(c, transferSeparateInput);
  const db = c.env.DB;
  const me = c.get('me').id;
  const transferId = c.req.param('id');
  await db.batch(
    value.ids.flatMap((id) => [
      db
        .prepare(
          `INSERT INTO transactions (id, date, description, amount, account_id,
              paid_by, transfer_id, child_use, created_by)
            SELECT ?1, ?2, ?3, amount, account_id, ?4, transfer_id, child_use, ?4
            FROM transactions
            WHERE id = ?5 AND transfer_id = ?6 AND ${REAL}`,
        )
        .bind(
          crypto.randomUUID(),
          value.date,
          value.description,
          me,
          id,
          transferId,
        ),
      db
        .prepare(
          // Solo se il lato nuovo c'è: il trasferimento non resta a metà. Il
          // modo d'uso l'aveva scritto il trasferimento, e torna da decidere.
          `UPDATE transactions SET transfer_id = NULL, apart = 1,
              transfer_hint = NULL, child_use = NULL,
              updated_at = datetime('now')
            WHERE id = ?1 AND transfer_id = ?2 AND ${REAL}
              AND (SELECT count(*) FROM transactions
                    WHERE transfer_id = ?2) = 3`,
        )
        .bind(id, transferId),
    ]),
  );
  return c.body(null, 204);
});
/** Collega due movimenti esistenti, per esempio importati da due banche. */
api.post('/transfers/link', async (c) => {
  const { firstId, secondId } = await input(c, transferLinkInput);
  const db = c.env.DB;
  const id = crypto.randomUUID();
  const { meta } = await linkPair(db, firstId, secondId, id).run();
  if (meta.changes !== 2)
    fail(
      409,
      'Servono due movimenti non ancora collegati, con importi opposti e su conti diversi.',
    );
  return c.json({ id }, 201);
});
/** «Non è un giroconto»: le due righe restano separate e Cash non lo richiede. */
api.post('/transfers/dismiss', async (c) => {
  const { firstId, secondId } = await input(c, transferLinkInput);
  const { meta } = await c.env.DB.prepare(
    `UPDATE transactions SET apart = 1, transfer_hint = NULL,
        updated_at = datetime('now')
      WHERE id IN (?1, ?2) AND transfer_id IS NULL AND EXISTS (
        SELECT 1 FROM transactions a
          JOIN transactions b ON b.transfer_hint = a.transfer_hint
        WHERE a.id = ?1 AND b.id = ?2 AND a.id <> b.id)`,
  )
    .bind(firstId, secondId)
    .run();
  if (meta.changes !== 2) fail(409, 'Questa proposta non c’è più.');
  return c.body(null, 204);
});
/** Crea sull'altro conto il lato mancante, per esempio un prelievo. */
api.post('/transfers/from-transaction', async (c) => {
  const { transactionId, accountId } = await input(c, transferFromInput);
  const db = c.env.DB;
  const source = await transaction(db, transactionId);
  if (source.transferId) fail(409, 'Il movimento è già un trasferimento.');
  if (source.accountId === accountId) fail(409, 'Scegli un conto diverso.');
  const real = await realTwin(
    db,
    { accountId, amount: -source.amount, date: source.date },
    7,
  );
  await db.batch(
    real
      ? [linkPair(db, source.id, real.id)]
      : otherSide(db, source.id, accountId, c.get('me').id),
  );
  const { transferId: id } = await transaction(db, source.id);
  if (!id) fail(409, 'Nel frattempo il movimento è cambiato. Riprova.');
  return c.json({ id }, 201);
});
/** Separati a mano: Cash non li unisce di nuovo. */
api.delete('/transfers/:id', async (c) => {
  await run(
    c.env.DB.prepare(
      `UPDATE transactions SET transfer_id = NULL, apart = 1,
          updated_at = datetime('now') WHERE transfer_id = ?`,
    ).bind(c.req.param('id')),
  );
  return c.body(null, 204);
});

api.post('/recurring', async (c) => {
  const value = await input(c, recurringCreateInput);
  const id = value.id ?? crypto.randomUUID();
  // Chi riprova dopo una risposta persa ritrova la sua scadenza: valgono gli
  // ultimi dati scritti nella finestra.
  await c.env.DB.prepare(
    `INSERT INTO recurring (id, description, amount, account_id, category_id,
        paid_by, frequency, next_date, anchor_day, active, notes, match_text,
        variable, last_date, remind_days)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT (id) DO UPDATE SET description = excluded.description,
        amount = excluded.amount, account_id = excluded.account_id,
        category_id = excluded.category_id, paid_by = excluded.paid_by,
        frequency = excluded.frequency, next_date = excluded.next_date,
        anchor_day = excluded.anchor_day, active = excluded.active,
        notes = excluded.notes, match_text = excluded.match_text,
        variable = excluded.variable, last_date = excluded.last_date,
        remind_days = excluded.remind_days`,
  )
    .bind(
      id,
      value.description,
      value.amount,
      value.accountId,
      value.categoryId,
      value.paidBy,
      value.frequency,
      value.nextDate,
      Number(value.nextDate.slice(8)),
      Number(value.active),
      value.notes,
      value.matchText,
      Number(value.variable),
      value.lastDate,
      value.remindDays,
    )
    .run();
  await afterChange(() => updateRecurring(c.env.DB, romeDate()));
  return c.json({ id }, 201);
});
api.put('/recurring/:id', async (c) => {
  const value = await input(c, recurringInput);
  await run(
    c.env.DB.prepare(
      `UPDATE recurring SET description = ?1, amount = ?2, account_id = ?3,
          category_id = ?4, paid_by = ?5, frequency = ?6,
          anchor_day = CASE WHEN next_date = ?7 THEN anchor_day ELSE ?8 END,
          next_date = ?7, active = ?9, notes = ?10, match_text = ?11,
          variable = ?12, last_date = ?13, remind_days = ?14
        WHERE id = ?15`,
    ).bind(
      value.description,
      value.amount,
      value.accountId,
      value.categoryId,
      value.paidBy,
      value.frequency,
      value.nextDate,
      Number(value.nextDate.slice(8)),
      Number(value.active),
      value.notes,
      value.matchText,
      Number(value.variable),
      value.lastDate,
      value.remindDays,
      c.req.param('id'),
    ),
  );
  await afterChange(() => updateRecurring(c.env.DB, romeDate()));
  return c.body(null, 204);
});
api.put('/recurring/:id/reminder', async (c) => {
  const { remindDays } = await input(c, reminderInput);
  await run(
    c.env.DB.prepare('UPDATE recurring SET remind_days = ? WHERE id = ?').bind(
      remindDays,
      c.req.param('id'),
    ),
  );
  return c.body(null, 204);
});
api.delete('/recurring/:id', async (c) => {
  if (!(await deleteRecurring(c.env.DB, c.req.param('id')))) missing();
  return c.body(null, 204);
});

api.post('/suggestions/:merchant/accept', async (c) => {
  if (!(await acceptSuggestion(c.env.DB, c.req.param('merchant')))) missing();
  // Collega subito i pagamenti che hanno fatto nascere la proposta.
  await afterChange(() => updateRecurring(c.env.DB, romeDate()));
  return c.body(null, 204);
});
api.delete('/suggestions/:merchant', async (c) => {
  if (!(await dismissSuggestion(c.env.DB, c.req.param('merchant')))) missing();
  return c.body(null, 204);
});

/** Sposta la scadenza in avanti, ma solo se nessuno l'ha già fatto. */
async function advance(db: D1Database, id: string, dueDate: string) {
  const row = await db
    .prepare(
      'SELECT frequency, anchor_day AS anchorDay FROM recurring WHERE id = ?',
    )
    .bind(id)
    .first<{ frequency: Frequency; anchorDay: number }>();
  if (!row) return missing();
  return db
    .prepare(
      `UPDATE recurring SET next_date = ?1,
          active = CASE WHEN last_date < ?1 THEN 0 ELSE active END,
          remind_days = CASE WHEN last_date < ?1 THEN NULL ELSE remind_days END
        WHERE id = ?2 AND next_date = ?3`,
    )
    .bind(nextOccurrence(dueDate, row.frequency, row.anchorDay), id, dueDate);
}
const ALREADY_DONE = 'Questa scadenza è già stata registrata da qualcuno.';

api.post('/recurring/:id/confirm', async (c) => {
  const value = await input(c, recurringConfirmInput);
  const db = c.env.DB;
  const id = c.req.param('id');
  const accountId = await db
    .prepare('SELECT account_id FROM recurring WHERE id = ?')
    .bind(id)
    .first<string>('account_id');
  if (accountId) await refuseTwin(db, { ...value, accountId });
  const [created] = await db.batch([
    db
      .prepare(
        `INSERT INTO transactions (id, date, description, amount, account_id,
            category_id, paid_by, notes, created_by, recurring_id, excluded)
          SELECT ?1, ?2, description, ?3, account_id, category_id, paid_by,
            notes, ?4, id,
            EXISTS (SELECT 1 FROM accounts
              WHERE id = recurring.account_id AND ${ASIDE})
          FROM recurring WHERE id = ?5 AND next_date = ?6`,
      )
      .bind(
        crypto.randomUUID(),
        value.date,
        value.amount,
        c.get('me').id,
        id,
        value.dueDate,
      ),
    await advance(db, id, value.dueDate),
  ]);
  if (!created!.meta.changes) fail(409, ALREADY_DONE);
  return c.body(null, 204);
});
/** La spesa è già fra i movimenti, o questa volta non c'è. */
api.post('/recurring/:id/skip', async (c) => {
  const { dueDate } = await input(c, recurringSkipInput);
  const { meta } = await (
    await advance(c.env.DB, c.req.param('id'), dueDate)
  ).run();
  if (!meta.changes) fail(409, ALREADY_DONE);
  return c.body(null, 204);
});

api.put('/budgets', async (c) => {
  const value = await input(c, budgetInput);
  await c.env.DB.prepare(
    `INSERT INTO budgets (category_id, month, amount) VALUES (?, ?, ?)
      ON CONFLICT DO UPDATE SET amount = excluded.amount`,
  )
    .bind(value.categoryId, value.month, value.amount)
    .run();
  return c.body(null, 204);
});

// Un parametro D1 arriva a 2 MB: 500 righe stanno sempre sotto.
const IMPORT_CHUNK = 500;

/**
 * Con due persone nella stessa banca è facile scegliere il conto dell'altra: se
 * quasi tutte le righe sono già lì, e non in quello scelto, il file si ferma.
 */
async function refuseWrongAccount(
  db: D1Database,
  rows: { accountId: string; date: string; amount: number }[],
) {
  const { accountId } = rows[0]!;
  if (rows.length < 3 || rows.some((row) => row.accountId !== accountId))
    return;
  const { results } = await db
    .prepare(
      `SELECT a.id, a.name, count(DISTINCT r.key) AS count
        FROM json_each(?1) r
          JOIN transactions t ON t.amount = r.value ->> 1
            AND t.date = r.value ->> 0
          JOIN accounts a ON a.id = t.account_id
        GROUP BY a.id ORDER BY count DESC`,
    )
    .bind(JSON.stringify(rows.map((row) => [row.date, row.amount])))
    .all<{ id: string; name: string; count: number }>();
  const here = results.find((item) => item.id === accountId)?.count ?? 0;
  const [most] = results;
  if (most && most.count >= rows.length * 0.8 && here < rows.length * 0.5)
    fail(
      409,
      `Questi movimenti sono già in «${most.name}»: controlla il conto scelto.`,
    );
}

/**
 * I movimenti più vecchi di quelli letti dalla banca erano già nel suo saldo:
 * si toglie dal saldo di partenza ciò che ora si vede in dettaglio.
 *
 * Gli stessi id passano due volte nello stesso batch: con «+» prima degli
 * inserimenti e con «-» dopo. Le righe che c'erano già si annullano, e resta
 * tolto solo ciò che è entrato davvero.
 */
const keepBankBalance = (db: D1Database, ids: string[], sign: '+' | '-') =>
  db
    .prepare(
      `UPDATE accounts SET opening_balance = opening_balance ${sign} old.total
        FROM (SELECT t.account_id AS id, sum(t.amount) AS total
          FROM transactions t WHERE t.id IN (SELECT value FROM json_each(?))
            AND t.date < (SELECT min(date_from) FROM account_imports i
              WHERE i.account_id = t.account_id AND i.file_name = '${SOURCE}')
            AND EXISTS (SELECT 1 FROM bank_login_accounts b
              WHERE b.account_id = t.account_id AND b.balance IS NOT NULL)
          GROUP BY 1) AS old
        WHERE accounts.id = old.id AND accounts.kind IN ('bank', 'savings')`,
    )
    .bind(JSON.stringify(ids));

/**
 * Le righe di un estratto già arrivate con l'open banking, o scritte a mano,
 * hanno un'altra descrizione: si riconoscono da importo e data, prendono la
 * chiave dell'estratto e non vengono inserite una seconda volta. La scrittura
 * torna a chi chiama, che la esegue insieme agli inserimenti.
 */
async function claimSynced<
  T extends Pick<
    ImportInput['rows'][number],
    'accountId' | 'date' | 'amount' | 'description' | 'notes'
  > & { id: string; importKey: string },
>(
  db: D1Database,
  rows: T[],
): Promise<{ rows: T[]; claims: D1PreparedStatement[] }> {
  const accounts = JSON.stringify([
    ...new Set(rows.map((row) => row.accountId)),
  ]);
  const [synced, keys] = (await db.batch([
    db
      .prepare(
        `SELECT id, account_id AS accountId, date, bank_date AS bankDate, amount,
            description || ' ' || notes AS text FROM transactions
          WHERE import_key IS NULL
            AND account_id IN (SELECT value FROM json_each(?1))
            -- Un CSV di Cash riporta gli stessi movimenti, con il loro id.
            AND id NOT IN (SELECT value FROM json_each(?2))`,
      )
      .bind(accounts, JSON.stringify(rows.map((row) => row.id))),
    db
      .prepare(
        `SELECT account_id AS accountId, import_key AS importKey
          FROM transactions WHERE import_key IS NOT NULL
            AND account_id IN (SELECT value FROM json_each(?))`,
      )
      .bind(accounts),
  ])) as unknown as [
    D1Result<{
      id: string;
      accountId: string;
      date: string;
      bankDate: string | null;
      amount: number;
      text: string;
    }>,
    D1Result<{ accountId: string; importKey: string }>,
  ];
  if (!synced.results.length) return { rows, claims: [] };
  const present = new Set(
    keys.results.map((item) => `${item.accountId}\n${item.importKey}`),
  );
  const claims: { id: string; key: string }[] = [];
  const claimed = new Set<T>();
  for (const accountId of new Set(synced.results.map((r) => r.accountId))) {
    const candidates = synced.results.filter((r) => r.accountId === accountId);
    const incoming = rows.filter(
      (row) =>
        row.accountId === accountId &&
        !present.has(`${accountId}\n${row.importKey}`),
    );
    reconcile(
      incoming.map((row) => ({
        ...row,
        text: `${row.description} ${row.notes}`,
      })),
      candidates,
    ).forEach((match, index) => {
      if (match === undefined) return;
      const row = incoming[index]!;
      claimed.add(row);
      claims.push({ id: candidates[match]!.id, key: row.importKey });
    });
  }
  return {
    rows: rows.filter((row) => !claimed.has(row)),
    claims: claims.length
      ? [
          db
            .prepare(
              `UPDATE transactions SET import_key = (
                  SELECT value ->> 'key' FROM json_each(?1)
                  WHERE value ->> 'id' = transactions.id)
                WHERE import_key IS NULL
                  AND id IN (SELECT value ->> 'id' FROM json_each(?1))`,
            )
            .bind(JSON.stringify(claims)),
        ]
      : [],
  };
}

api.post('/imports', async (c) => {
  const value = await input(c, importInput);
  const db = c.env.DB;
  const me = c.get('me').id;
  await refuseWrongAccount(db, value.rows);
  const keyed = withImportKeys(value.rows).map((row) => ({
    ...row,
    id: row.id ?? crypto.randomUUID(),
  }));
  const { rows, claims } = await claimSynced(db, keyed);
  const chunks = Array.from(
    { length: Math.ceil(rows.length / IMPORT_CHUNK) },
    (_, index) =>
      JSON.stringify(
        rows.slice(index * IMPORT_CHUNK, (index + 1) * IMPORT_CHUNK),
      ),
  );
  const importId = crypto.randomUUID();
  const inserts = chunks.map((chunk) =>
    db
      .prepare(
        `INSERT INTO transactions (id, date, time, description, amount,
            account_id, category_id, paid_by, notes, excluded, exceptional,
            event, child_use, transfer_id, import_key, created_by)
          SELECT value ->> 'id', value ->> 'date', value ->> 'time',
            value ->> 'description', value ->> 'amount',
            value ->> 'accountId', value ->> 'categoryId', value ->> 'paidBy',
            value ->> 'notes', value ->> 'excluded', value ->> 'exceptional',
            value ->> 'event', value ->> 'childUse', value ->> 'transferId',
            value ->> 'importKey', ?2
          FROM json_each(?1) WHERE true
          ON CONFLICT DO NOTHING`,
      )
      .bind(chunk, me),
  );
  // Un CSV può contenere un solo lato di un trasferimento: da solo non lo è.
  const repairs = rows.some((row) => row.transferId)
    ? [
        db.prepare(
          `UPDATE transactions SET transfer_id = NULL WHERE transfer_id IN (
            SELECT transfer_id FROM transactions WHERE transfer_id IS NOT NULL
            GROUP BY transfer_id
            HAVING count(*) <> 2 OR sum(amount) <> 0
              OR count(DISTINCT account_id) <> 2)`,
        ),
      ]
    : [];
  const ids = JSON.stringify(rows.map((row) => row.id));
  const inserted = `(SELECT count(*) FROM transactions
    WHERE id IN (SELECT value FROM json_each(?)))`;
  // Il periodo si scrive prima di toccare il saldo, così i due passaggi di
  // `keepBankBalance` vedono la stessa prima lettura. Quanti movimenti sono
  // entrati lo dice la differenza fra prima e dopo.
  const coverage = value.coverage
    ? {
        start: db
          .prepare(
            `INSERT INTO account_imports
              (id, account_id, date_from, date_to, file_name, added, created_by)
              SELECT ?, ?, ?, ?, ?, -${inserted}, ?`,
          )
          .bind(
            importId,
            value.coverage.accountId,
            value.coverage.from,
            value.coverage.to,
            value.fileName,
            ids,
            me,
          ),
        end: db
          .prepare(
            `UPDATE account_imports SET added = added + ${inserted} WHERE id = ?`,
          )
          .bind(ids, importId),
      }
    : undefined;
  const before = [
    ...claims,
    ...(coverage ? [coverage.start] : []),
    keepBankBalance(
      db,
      rows.map((row) => row.id),
      '+',
    ),
  ];
  // Tutto insieme: un'interruzione non lascia il saldo a metà strada.
  const results = await db.batch([
    ...before,
    ...inserts,
    ...repairs,
    keepBankBalance(
      db,
      rows.map((row) => row.id),
      '-',
    ),
    ...(coverage ? [coverage.end] : []),
  ]);
  const added = results
    .slice(before.length, before.length + inserts.length)
    .reduce((sum, result) => sum + result.meta.changes, 0);
  await afterChange(
    () => mergeMisplaced(db),
    () => settleFamily(db),
    () => updateRecurring(db, romeDate()),
  );
  return c.json({
    added,
    present: keyed.length - added,
  } satisfies ImportResult);
});

/** Gli errori della banca sono già scritti per chi usa Cash. */
const withBank = async <T>(action: () => Promise<T>): Promise<T> => {
  try {
    return await action();
  } catch (cause) {
    if (cause instanceof BankError) return fail(502, cause.message);
    throw cause;
  }
};

api.get('/bank/list', async (c) =>
  c.json(await withBank(() => listBanks(c.env, c.get('me')))),
);

/** La chiave entra soltanto: nessuna risposta la riporta. */
api.put('/bank/app', async (c) => {
  const value = await input(c, bankAppInput);
  await withBank(() =>
    saveApp(
      c.env,
      c.get('me').id,
      value,
      redirectUrl(new URL(c.req.url).origin),
    ),
  );
  return c.body(null, 204);
});

/** La procedura guidata: chiavi create nel browser, registrazione, attivazione. */
api.put('/bank/app/draft', async (c) => {
  const pair = await input(c, bankDraftInput);
  await withBank(() => startDraft(c.env, c.get('me').id, pair));
  return c.body(null, 204);
});
api.delete('/bank/app/draft', async (c) => {
  await c.env.DB.prepare('DELETE FROM bank_app_drafts WHERE member_id = ?')
    .bind(c.get('me').id)
    .run();
  return c.body(null, 204);
});
api.post('/bank/app/register', async (c) => {
  const { command, email } = await input(c, bankRegisterInput);
  const token = panelToken(command);
  if (!token)
    return fail(
      400,
      'Nel testo incollato manca il codice di accesso: copia tutto il riquadro.',
    );
  const details = bankAppDetails(new URL(c.req.url).origin, email);
  await withBank(() => registerDraft(c.env, c.get('me').id, token, details));
  return c.body(null, 204);
});
api.post('/bank/app/check', async (c) => {
  const { appId } = await input(c, bankCheckInput);
  const url = redirectUrl(new URL(c.req.url).origin);
  const active = await withBank(() =>
    checkDraft(c.env, c.get('me').id, url, appId),
  );
  return c.json({ active });
});

api.delete('/bank/app', async (c) => {
  const { meta } = await c.env.DB.prepare(
    `DELETE FROM bank_apps WHERE member_id = ?1 AND NOT EXISTS (
        SELECT 1 FROM bank_logins WHERE member_id = ?1 AND own_app = 1)`,
  )
    .bind(c.get('me').id)
    .run();
  if (!meta.changes) fail(409, 'Prima scollega le banche che usano la chiave.');
  return c.body(null, 204);
});

/** Il consenso alla banca può darlo solo chi è titolare del conto. */
async function connectionTarget(
  db: D1Database,
  me: Member,
  value: z.infer<typeof bankConnectInput>,
) {
  if ('connectionId' in value) {
    const login = await db
      .prepare(
        'SELECT bank, member_id AS memberId FROM bank_logins WHERE id = ?',
      )
      .bind(value.connectionId)
      .first<{ bank: string; memberId: string }>();
    if (!login) return missing();
    if (login.memberId !== me.id)
      fail(403, 'Può rinnovarlo solo chi ha collegato la banca.');
    return { bank: login.bank, loginId: value.connectionId };
  }
  const account = await db
    .prepare(
      `SELECT ifnull(bank_name, bank) AS bank, owner_id AS ownerId,
          (SELECT child FROM members WHERE id = owner_id) AS child
        FROM accounts WHERE id = ?`,
    )
    .bind(value.accountId)
    .first<{
      bank: string | null;
      ownerId: string | null;
      child: number | null;
    }>();
  if (!account) return missing();
  if (account.child)
    fail(
      403,
      'Il conto è di un figlio: per ora si aggiorna a mano o importando un file.',
    );
  if (account.ownerId && account.ownerId !== me.id)
    fail(403, 'Il conto è di un’altra persona: lo collega chi ne è titolare.');
  const { bank } = account;
  if (!bank)
    return fail(409, 'Scegli prima la banca nelle impostazioni del conto.');
  return { bank, accountId: value.accountId };
}

api.post('/bank/connect', async (c) => {
  const me = c.get('me');
  const target = await connectionTarget(
    c.env.DB,
    me,
    await input(c, bankConnectInput),
  );
  const url = await withBank(() =>
    startConnection(c.env, new URL(c.req.url).origin, me, target),
  );
  return c.json({ url });
});

/** Chi ha chiesto la lettura, con il browser da cui lo ha fatto. */
const present = (c: C) => ({
  memberId: c.get('me').id,
  presence: presenceOf(c.req.raw.headers),
});

/** La banca riporta qui il browser, già autenticato da Access. */
api.get('/bank/callback', async (c) => {
  const back = (error?: string) =>
    c.redirect(
      `/conti?${new URLSearchParams(error ? { errore: error } : { banca: 'collegata' })}`,
    );
  const code = c.req.query('code');
  const state = c.req.query('state');
  if (!code || !state) return back('Autorizzazione annullata.');
  try {
    await finishConnection(c.env, c.get('me'), state, code);
    await syncBanks(c.env, present(c));
  } catch (cause) {
    if (cause instanceof BankError) return back(cause.message);
    throw cause;
  }
  return back();
});

api.post('/bank/sync', async (c) => {
  await c.req.json().catch(() => undefined);
  await updateQuotes(c.env.DB);
  return c.json(await syncBanks(c.env, present(c)));
});
api.post('/bank/history', async (c) => {
  const { memberId, presence } = present(c);
  return c.json(await withBank(() => historyStep(c.env, memberId, presence)));
});
api.put('/bank/accounts/:id', async (c) => {
  const { accountId } = await input(c, bankAccountInput);
  const row = await c.env.DB.prepare(
    `SELECT b.kind, l.member_id AS memberId, a.kind AS target,
        a.owner_id AS ownerId
      FROM bank_login_accounts b JOIN bank_logins l ON l.id = b.login_id
        LEFT JOIN accounts a ON a.id = ?1 WHERE b.id = ?2`,
  )
    .bind(accountId, c.req.param('id'))
    .first<{
      kind: string;
      memberId: string;
      target: Account['kind'] | null;
      ownerId: string | null;
    }>();
  if (!row || (accountId && !row.target)) return missing();
  const me = c.get('me').id;
  if (row.memberId !== me)
    fail(403, 'Può abbinarlo solo chi ha collegato la banca.');
  if (row.ownerId && row.ownerId !== me)
    fail(403, 'Il conto è di un’altra persona: scegline uno tuo o comune.');
  if (row.target && !canReceive(row.kind, row.target))
    fail(
      409,
      row.kind === 'CARD'
        ? 'È una carta: scegli un conto di tipo Carta.'
        : 'È un conto corrente: scegli un conto corrente, un risparmio o una carta prepagata.',
    );
  const taken = await c.env.DB.prepare(
    'SELECT 1 FROM bank_login_accounts WHERE account_id = ? AND id <> ?',
  )
    .bind(accountId, c.req.param('id'))
    .first();
  if (taken) fail(409, 'Questo conto riceve già i movimenti di un altro.');
  // Un conto nuovo riparte dai propri movimenti.
  await c.env.DB.batch([
    ...forgetPages(c.env.DB, 'id', c.req.param('id')),
    c.env.DB.prepare(
      `UPDATE bank_login_accounts SET account_id = ?, synced_to = NULL,
          history_from = NULL, history_added = 0, skipped = '{}' WHERE id = ?`,
    ).bind(accountId, c.req.param('id')),
  ]);
  return c.body(null, 204);
});
api.delete('/bank/connections/:id', async (c) => {
  const other = await c.env.DB.prepare(
    'SELECT 1 FROM bank_logins WHERE id = ? AND member_id <> ?',
  )
    .bind(c.req.param('id'), c.get('me').id)
    .first();
  if (other) fail(403, 'Può scollegarla solo chi ha collegato la banca.');
  if (!(await disconnect(c.env, c.req.param('id')))) missing();
  return c.body(null, 204);
});
