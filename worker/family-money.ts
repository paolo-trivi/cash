import { shiftDays } from '../src/domain/dates';
import { sameShop, TWIN_DAYS } from '../src/domain/receipts';
import { pairTransfers, party, type Movable } from '../src/domain/transfers';

/**
 * Il denaro che si sposta soltanto: trasferimenti fra conti della famiglia e
 * addebiti della carta. Ogni regola parte dai movimenti già in Cash, quindi non
 * conta in che ordine arrivano conti, carte e file.
 */

/** L'addebito mensile della carta, non un acquisto fatto con la carta. */
export const CARD_SETTLEMENT =
  /\b(?:addebito|saldo|estratto(?: conto)?|e\/?\s?c)\s+(?:(?!pos\b|presso\b)\S+\s+){0,4}?cart[ae] di credito/i;

/** Movimenti veri, di banca o di estratto, non ancora in un trasferimento. */
const open = (row: string) => `${row}.transfer_id IS NULL AND ${row}.apart = 0
  AND (${row}.bank_ref IS NOT NULL OR ${row}.import_key IS NOT NULL)`;

/**
 * Due movimenti già presenti diventano i due lati di un trasferimento: tutti e
 * due insieme, o nessuno. Devono essere liberi, opposti e su conti diversi;
 * chi chiama lo sa da `meta.changes === 2`.
 */
export const linkPair = (
  db: D1Database,
  firstId: string,
  secondId: string,
  transferId: string = crypto.randomUUID(),
) =>
  db
    .prepare(
      `UPDATE transactions SET transfer_id = ?1, apart = 0,
          transfer_hint = NULL, updated_at = datetime('now')
        WHERE id IN (?2, ?3) AND EXISTS (
          SELECT 1 FROM transactions a JOIN transactions b
          WHERE a.id = ?2 AND b.id = ?3 AND a.amount = -b.amount
            AND a.account_id <> b.account_id
            AND a.transfer_id IS NULL AND b.transfer_id IS NULL)`,
    )
    .bind(transferId, firstId, secondId);

/**
 * Un movimento già presente diventa un lato del trasferimento, se è ancora
 * libero e il suo conto non ha già quel lato. L'altro lato si scrive nello
 * stesso batch, a condizione che questo sia riuscito.
 */
export const claimSide = (db: D1Database, transferId: string, id: string) =>
  db
    .prepare(
      `UPDATE transactions SET transfer_id = ?1, apart = 0,
          transfer_hint = NULL, updated_at = datetime('now')
        WHERE id = ?2 AND transfer_id IS NULL AND NOT EXISTS (
          SELECT 1 FROM transactions o WHERE o.transfer_id = ?1
            AND o.account_id = transactions.account_id)`,
    )
    .bind(transferId, id);

/**
 * Le carte o i mutui addebitati su un conto. Se non è stato indicato, vale
 * l'unico conto corrente dello stesso accesso alla banca o, se manca, l'unico
 * collegato dello stesso intestatario, o di tutta la famiglia.
 */
export async function debitedOn(
  db: D1Database,
  kind: 'card' | 'loan',
  accountId: string,
): Promise<string[]> {
  const only = (from: string) =>
    `(SELECT iif(count(*) = 1, min(a.id), NULL) FROM bank_login_accounts b
      JOIN accounts a ON a.id = b.account_id WHERE a.kind = 'bank' ${from})`;
  const { results } = await db
    .prepare(
      `SELECT id FROM accounts c WHERE kind = ?1 AND archived = 0
        AND ?2 = coalesce(debit_account_id,
          ${only(`AND b.login_id = (SELECT login_id FROM bank_login_accounts
            WHERE account_id = c.id)`)},
          ${only('AND a.owner_id = c.owner_id')},
          ${only('AND (a.owner_id IS NULL OR c.owner_id IS NULL)')})`,
    )
    .bind(kind, accountId)
    .all<{ id: string }>();
  return results.map((item) => item.id);
}

/** Le ultime due cifre della carta, di solito le uniche leggibili. */
const cardDigits = (text: string) =>
  /carta n[.°]?\s*((?:[\dx*•]\s*){13,16})/i
    .exec(text)?.[1]!
    .replace(/\s/g, '')
    .match(/\d{2}$/)?.[0];

/** Di solito un addebito paga le spese del mese prima. */
const coveredMonth = (date: string) =>
  shiftDays(`${date.slice(0, 7)}-01`, -1).slice(0, 7);

interface Settlement {
  id: string;
  date: string;
  description: string;
  notes: string;
  amount: number;
  excluded: number;
  ref: string;
}

/**
 * Trasforma l'addebito mensile in un trasferimento verso la carta, così le sue
 * spese non si contano due volte. Vale anche per gli addebiti arrivati prima
 * della carta, ma solo se in Cash ci sono le spese che pagano: altrimenti
 * l'addebito è l'unica traccia di quelle spese e resta un'uscita. Fra più carte
 * decidono le cifre già viste, poi la somma del mese; nel dubbio si esclude.
 */
async function settleCards(db: D1Database): Promise<void> {
  const { results: accounts } = await db
    .prepare(
      `SELECT debit_account_id AS id FROM accounts
          WHERE kind = 'card' AND archived = 0 AND debit_account_id IS NOT NULL
        UNION SELECT b.account_id FROM bank_login_accounts b
          JOIN accounts a ON a.id = b.account_id WHERE a.kind = 'bank'`,
    )
    .all<{ id: string }>();
  for (const { id: accountId } of accounts) {
    const cards = (await debitedOn(db, 'card', accountId)).filter(
      (id) => id !== accountId,
    );
    if (!cards.length) continue;
    const json = JSON.stringify(cards);
    const [waiting, past, days, debts] = (await db.batch([
      db
        .prepare(
          `SELECT t.id, t.date, t.description, t.notes, t.amount, t.excluded,
              ifnull(t.bank_ref, t.id) AS ref
            FROM transactions t WHERE t.account_id = ? AND t.amount < 0
              AND ${open('t')}
              AND t.description || ' ' || t.notes LIKE '%cart_ di credito%'
            ORDER BY t.date`,
        )
        .bind(accountId),
      db
        .prepare(
          `SELECT c.account_id AS card, p.notes FROM transactions c
            JOIN transactions p ON p.transfer_id = c.transfer_id AND p.id <> c.id
            WHERE c.account_id IN (SELECT value FROM json_each(?1))
              AND p.account_id = ?2 AND p.amount < 0
            ORDER BY p.date`,
        )
        .bind(json, accountId),
      db
        .prepare(
          `SELECT account_id AS card, date, -sum(amount) AS spent
            FROM transactions WHERE transfer_id IS NULL
              AND account_id IN (SELECT value FROM json_each(?))
            GROUP BY 1, 2`,
        )
        .bind(json),
      db
        .prepare(
          `SELECT a.id AS card,
              a.opening_balance + ifnull(sum(t.amount), 0) AS balance
            FROM accounts a LEFT JOIN transactions t ON t.account_id = a.id
            WHERE a.id IN (SELECT value FROM json_each(?)) GROUP BY a.id`,
        )
        .bind(json),
    ])) as unknown as [
      D1Result<Settlement>,
      D1Result<{ card: string; notes: string }>,
      D1Result<{ card: string; date: string; spent: number }>,
      D1Result<{ card: string; balance: number }>,
    ];
    const digitsOf = new Map<string, string>();
    for (const { card, notes } of past.results) {
      const digits = cardDigits(notes);
      if (digits) digitsOf.set(card, digits);
    }
    const balance = new Map(
      debts.results.map((row) => [row.card, row.balance]),
    );

    for (const row of waiting.results) {
      if (!CARD_SETTLEMENT.test(`${row.description} ${row.notes}`)) continue;
      const month = coveredMonth(row.date);
      const spentBy = (card: string, match: (date: string) => boolean) =>
        days.results
          .filter((item) => item.card === card && match(item.date))
          .reduce((sum, item) => sum + item.spent, 0);
      // Il giorno di chiusura cambia da banca a banca: le spese di 15-45 giorni
      // prima sono comprese comunque.
      const from = shiftDays(row.date, -45);
      const to = shiftDays(row.date, -15);
      const covered = (card: string) =>
        spentBy(card, (date) => date >= from && date <= to) > 0;
      // Ci sono le spese, o un debito scritto a mano che le comprende.
      if (
        !cards.some((card) => covered(card) || balance.get(card)! <= row.amount)
      )
        continue;
      const digits = cardDigits(row.notes);
      const same = cards.filter(
        (card) => digits && digitsOf.get(card) === digits,
      );
      const card = (
        same.length
          ? [same]
          : [
              cards,
              cards.filter(
                (item) =>
                  spentBy(item, (date) => date.startsWith(month)) ===
                  -row.amount,
              ),
              digits ? cards.filter((item) => !digitsOf.has(item)) : [],
            ]
      ).find((list) => list.length === 1)?.[0];
      if (!card) {
        if (!row.excluded)
          await db
            .prepare('UPDATE transactions SET excluded = 1 WHERE id = ?')
            .bind(row.id)
            .run();
        continue;
      }
      if (digits) digitsOf.set(card, digits);
      balance.set(card, balance.get(card)! - row.amount);
      const transferId = crypto.randomUUID();
      await db.batch([
        // Prima si prende l'addebito, e solo se è ancora libero: tutto il
        // resto dipende da questo, così due elaborazioni insieme non scrivono
        // due accrediti.
        db
          .prepare(
            `UPDATE transactions SET transfer_id = ?1, excluded = 0,
                updated_at = datetime('now')
              WHERE id = ?2 AND transfer_id IS NULL AND apart = 0`,
          )
          .bind(transferId, row.id),
        // La carta può avere già il suo accredito, letto dalla banca.
        db
          .prepare(
            `UPDATE transactions SET transfer_id = ?1 WHERE id = (
                SELECT id FROM transactions WHERE account_id = ?2
                  AND transfer_id IS NULL AND apart = 0 AND amount = ?3
                  AND date BETWEEN ?4 AND ?5
                ORDER BY abs(julianday(date) - julianday(?6)) LIMIT 1)
              AND EXISTS (SELECT 1 FROM transactions WHERE transfer_id = ?1)`,
          )
          .bind(
            transferId,
            card,
            -row.amount,
            shiftDays(row.date, -5),
            shiftDays(row.date, 5),
            row.date,
          ),
        db
          .prepare(
            `INSERT INTO transactions (id, date, description, amount,
                account_id, transfer_id, bank_ref, created_by)
              SELECT ?1, date, description, -amount, ?2, transfer_id, ?3,
                created_by
              FROM transactions WHERE id = ?4 AND transfer_id = ?5
                AND NOT EXISTS (SELECT 1 FROM transactions
                  WHERE transfer_id = ?5 AND id <> ?4)`,
          )
          .bind(
            crypto.randomUUID(),
            card,
            `carta:${row.ref}`,
            row.id,
            transferId,
          ),
      ]);
    }
  }
}

/**
 * Unisce i due lati dei trasferimenti fra conti della famiglia. Le coppie solo
 * plausibili non si uniscono: le due righe prendono la stessa proposta, che una
 * persona conferma o rifiuta in Movimenti.
 */
async function linkTransfers(db: D1Database): Promise<void> {
  const [rows, names] = (await db.batch([
    db.prepare(
      // Le note della banca contengono già la descrizione: ripeterla farebbe
      // leggere «da A Bonifico da A» come il nome di qualcuno.
      `SELECT t.id, t.account_id AS accountId, t.date, t.amount,
          iif(instr(t.notes, t.description), t.notes,
            t.description || ' ' || t.notes) AS text, b.holder, b.iban
        FROM transactions t JOIN accounts a ON a.id = t.account_id
          LEFT JOIN bank_login_accounts b ON b.account_id = a.id
        WHERE ${open('t')} AND t.excluded = 0
          AND a.kind IN ('bank', 'savings', 'card') AND EXISTS (
            SELECT 1 FROM transactions o WHERE o.amount = -t.amount
              AND o.date BETWEEN date(t.date, '-7 days')
                AND date(t.date, '+7 days')
              AND o.account_id <> t.account_id
              AND ${open('o')} AND o.excluded = 0)`,
    ),
    // Chi è di famiglia: le persone, e gli intestatari come li scrive la banca.
    db.prepare(
      `SELECT name FROM members UNION
        SELECT holder FROM bank_login_accounts WHERE holder IS NOT NULL`,
    ),
  ])) as unknown as [D1Result<Movable>, D1Result<{ name: string }>];
  const { linked, proposed } = pairTransfers(
    rows.results,
    names.results.map((item) => item.name),
  );
  // La proposta è l'id dell'uscita: non cambia da una lettura all'altra, così
  // chi non ha novità non viene riscritto. Le proposte non più valide spariscono.
  const hints = JSON.stringify(
    proposed.flatMap(([out, into]) => [
      [out, out],
      [into, out],
    ]),
  );
  await db.batch([
    ...linked.map(([out, into]) => linkPair(db, out, into)),
    db
      .prepare(
        `UPDATE transactions SET transfer_hint = n.hint
          FROM (SELECT t.id, (SELECT h.value ->> 1 FROM json_each(?1) h
              WHERE h.value ->> 0 = t.id) AS hint
            FROM transactions t WHERE t.transfer_hint IS NOT NULL
              OR t.id IN (SELECT value ->> 0 FROM json_each(?1))) n
          WHERE transactions.id = n.id
            AND transactions.transfer_hint IS NOT n.hint`,
      )
      .bind(hints),
  ]);
}

/** Giorni dopo i quali la banca ha di sicuro registrato una spesa. */
const SETTLED_DAYS = 10;

/**
 * Una spesa scritta a mano o da uno scontrino sul conto sbagliato: la sua banca
 * non l'ha mai portata, mentre su un altro conto c'è lo stesso importo, nello
 * stesso negozio e negli stessi giorni. Resta il movimento vero, con la
 * descrizione e la categoria scelte da chi l'ha scritta.
 */
export async function mergeMisplaced(db: D1Database): Promise<void> {
  const { results } = await db
    .prepare(
      `SELECT m.id, m.description, t.id AS realId,
          t.description || ' ' || t.notes AS text
        FROM transactions m
          JOIN accounts a ON a.id = m.account_id AND a.kind <> 'cash'
          JOIN transactions t ON t.amount = m.amount
            AND t.account_id <> m.account_id AND ${open('t')}
            AND t.date BETWEEN date(m.date, '-${TWIN_DAYS} days')
              AND date(m.date, '+${TWIN_DAYS} days')
        WHERE m.amount < 0 AND m.transfer_id IS NULL AND m.excluded = 0
          AND m.bank_ref IS NULL AND m.import_key IS NULL
          AND EXISTS (SELECT 1 FROM bank_login_accounts b
            WHERE b.account_id = m.account_id
              AND b.synced_to >= date(m.date, '+${SETTLED_DAYS} days'))
        ORDER BY m.date, m.id, abs(julianday(t.date) - julianday(m.date))`,
    )
    .all<{ id: string; description: string; realId: string; text: string }>();
  const used = new Set<string>();
  for (const { id, description, realId, text } of results) {
    if (used.has(id) || used.has(realId) || !sameShop(description, text))
      continue;
    used.add(id).add(realId);
    await db.batch([
      db
        .prepare(
          `UPDATE transactions SET description = m.description,
              category_id = ifnull(m.category_id, transactions.category_id),
              paid_by = ifnull(m.paid_by, transactions.paid_by),
              recurring_id = ifnull(transactions.recurring_id, m.recurring_id),
              exceptional = ifnull(transactions.exceptional, m.exceptional),
              event = ifnull(transactions.event, m.event),
              child_use = ifnull(transactions.child_use, m.child_use),
              notes = substr(iif(m.notes = '', '', m.notes || '. ')
                || transactions.notes, 1, 1000),
              updated_at = datetime('now')
            FROM transactions m WHERE m.id = ?1 AND transactions.id = ?2`,
        )
        .bind(id, realId),
      db.prepare('DELETE FROM transactions WHERE id = ?').bind(id),
    ]);
  }
}

/** Dopo ogni arrivo di movimenti, da una banca o da un file. */
export async function settleFamily(db: D1Database): Promise<void> {
  await settleCards(db);
  await linkTransfers(db);
}

const KEPT = 'saldi-carte:';

/**
 * Lo storico può portare addebiti di carte già pagati da tempo: il debito di
 * oggi non deve cambiare. Il saldo si segna nella stessa operazione che aggiunge
 * lo storico, così si ritrova anche se ci si ferma a metà.
 */
export const keepCardBalances = (db: D1Database, key: string) =>
  db
    .prepare(
      `INSERT INTO settings (key, value)
        SELECT ?, json_group_object(id, balance) FROM (
          SELECT a.id, a.opening_balance + ifnull(sum(t.amount), 0) AS balance
            FROM accounts a LEFT JOIN transactions t ON t.account_id = a.id
            WHERE a.kind = 'card' GROUP BY a.id)
        WHERE true ON CONFLICT DO NOTHING`,
    )
    .bind(KEPT + key);

/** Sistema trasferimenti e carte dopo lo storico, senza toccare i saldi. */
export async function settleHistory(db: D1Database): Promise<void> {
  const { results } = await db
    .prepare('SELECT key FROM settings WHERE key LIKE ?')
    .bind(`${KEPT}%`)
    .all<{ key: string }>();
  if (!results.length) return;
  await settleFamily(db);
  for (const { key } of results)
    await db.batch([
      db
        .prepare(
          `UPDATE accounts SET opening_balance = kept.value - (
              SELECT ifnull(sum(amount), 0) FROM transactions
                WHERE account_id = accounts.id)
            FROM json_each((SELECT value FROM settings WHERE key = ?)) kept
            WHERE accounts.id = kept.key`,
        )
        .bind(key),
      db.prepare('DELETE FROM settings WHERE key = ?').bind(key),
    ]);
}

/** Scrive sull'altro conto il lato mancante di un movimento. */
export const otherSide = (
  db: D1Database,
  id: string,
  accountId: string,
  createdBy: string | null = null,
) => {
  const transferId = crypto.randomUUID();
  return [
    claimSide(db, transferId, id),
    db
      .prepare(
        `INSERT INTO transactions (id, date, description, amount, account_id,
            paid_by, transfer_id, created_by)
          SELECT ?1, date, description, -amount, ?2, paid_by, transfer_id,
              ifnull(?3, created_by)
            FROM transactions WHERE transfer_id = ?4`,
      )
      .bind(crypto.randomUUID(), accountId, createdBy, transferId),
  ];
};

/** Nome e cognome, in qualunque ordine li scriva la banca. */
const person = (text: string, amount: number) => {
  const name = party(text, amount < 0)
    ?.toLowerCase()
    .match(/\p{L}{2,}/gu);
  return name && name.length > 1 ? name.sort().join(' ') : undefined;
};

/**
 * Verso un conto di famiglia non collegato, l'altro lato non arriverà mai da
 * solo. Se la stessa persona è già stata indicata a mano, sempre con lo stesso
 * conto, Cash lo scrive da sé. Vale per i movimenti arrivati da `since`.
 */
export async function completeTransfers(
  db: D1Database,
  since: string,
): Promise<void> {
  const { results: fresh } = await db
    .prepare(
      `SELECT t.id, t.account_id AS accountId, t.amount,
          t.description || ' ' || t.notes AS text
        FROM transactions t WHERE ${open('t')} AND t.excluded = 0
          AND t.transfer_hint IS NULL
          AND t.bank_ref IS NOT NULL AND t.created_at >= ?`,
    )
    .bind(since)
    .all<{ id: string; accountId: string; amount: number; text: string }>();
  const named = fresh.flatMap((row) => {
    const name = person(row.text, row.amount);
    return name ? [{ ...row, name }] : [];
  });
  if (!named.length) return;
  const { results: taught } = await db
    .prepare(
      `SELECT t.amount, t.description || ' ' || t.notes AS text,
          o.account_id AS other
        FROM transactions t
          JOIN transactions o ON o.transfer_id = t.transfer_id AND o.id <> t.id
          JOIN accounts a ON a.id = o.account_id
        WHERE o.bank_ref IS NULL AND o.import_key IS NULL AND a.archived = 0
          AND a.kind IN ('bank', 'savings')
          AND NOT EXISTS (
            SELECT 1 FROM bank_login_accounts WHERE account_id = a.id)
        ORDER BY t.date DESC LIMIT 500`,
    )
    .all<{ amount: number; text: string; other: string }>();
  const learned = new Map<string, Set<string>>();
  for (const { text, amount, other } of taught) {
    const name = person(text, amount);
    if (name)
      learned.set(name, (learned.get(name) ?? new Set<string>()).add(other));
  }
  for (const { id, accountId, name } of named) {
    const [other, ...rest] = learned.get(name) ?? [];
    if (other && !rest.length && other !== accountId)
      await db.batch(otherSide(db, id, other));
  }
}
