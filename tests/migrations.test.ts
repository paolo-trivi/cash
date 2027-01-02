import { readFileSync, readdirSync } from 'node:fs';
import { getPlatformProxy } from 'wrangler';
import { expect, it } from 'vitest';
import { migrationProblems, privateData } from '../scripts/check-repo';

/** Righe inventate, valide per lo schema della migrazione 0005: non cambiano più. */
const SEED_AT = '0005';
const SEED = [
  "INSERT INTO members (id, email, name) VALUES ('m', 'anna@example.com', 'Anna')",
  "INSERT INTO accounts (id, name, kind, owner_id) VALUES ('a', 'Conto', 'bank', 'm'), ('b', 'Mutuo', 'loan', NULL)",
  "INSERT INTO categories (id, name) VALUES ('prova', 'Prova'), ('prova-figlia', 'Figlia')",
  "UPDATE categories SET parent_id = 'prova' WHERE id = 'prova-figlia'",
  "INSERT INTO category_rules (id, match_text, category_id) VALUES ('r', 'negozio inventato', 'prova')",
  "INSERT INTO recurring (id, description, amount, account_id, category_id, frequency, next_date, anchor_day) VALUES ('s', 'Affitto', -50000, 'a', 'prova', 'monthly', '2027-01-31', 31)",
  "INSERT INTO transactions (id, date, description, amount, account_id, category_id, created_by, recurring_id) VALUES ('t1', '2026-12-31', 'Affitto', -50000, 'a', 'prova', 'm', 's'), ('t2', '2026-12-31', 'Stipendio', 200000, 'a', NULL, 'm', NULL)",
  "INSERT INTO budgets (category_id, month, amount) VALUES ('prova', '2026-12', 60000)",
  "INSERT INTO account_imports (id, account_id, date_from, date_to, file_name, added, created_by) VALUES ('i', 'a', '2026-12-01', '2026-12-31', 'prova', 2, 'm')",
  "INSERT INTO bank_connections (id, bank, session_id, valid_until, created_by) VALUES ('c', 'Banca', 'x', '2027-06-30', 'm')",
  "INSERT INTO bank_authorizations (state, bank, account_id, valid_until, created_by) VALUES ('z', 'Banca', 'a', '2027-06-30', 'm')",
  "INSERT INTO bank_accounts (id, connection_id, name, kind, account_id) VALUES ('ba', 'c', 'Conto', 'CACC', 'a')",
  "INSERT INTO paypal_receipts (id, date, merchant, amount, transaction_id) VALUES ('p', '2026-12-31', 'Negozio', 1000, 't1')",
  "INSERT INTO settings (key, value) VALUES ('prova', '1')",
  "INSERT INTO recurring_suggestions (merchant, description, amount, account_id, frequency, next_date, payments) VALUES ('palestra', 'Palestra', -3000, 'a', 'monthly', '2027-01-10', 3)",
];

it('le migrazioni nuove conservano i dati già presenti', async () => {
  const { env, dispose } = await getPlatformProxy<{ DB: D1Database }>({
    persist: false,
    remoteBindings: false,
    envFiles: [],
  });
  try {
    const db = env.DB;
    const run = (statements: string[]) =>
      db.batch(statements.map((sql) => db.prepare(sql)));
    const snapshot = async () => {
      const { results } = await db
        .prepare(
          "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '\\_cf\\_%' ESCAPE '\\'",
        )
        .all<{ name: string }>();
      const counts: Record<string, number> = {};
      for (const { name } of results)
        counts[name] = (await db
          .prepare(`SELECT count(*) AS n FROM "${name}"`)
          .first<number>('n'))!;
      return counts;
    };
    const total = () =>
      db.prepare('SELECT sum(amount) AS n FROM transactions').first('n');

    const files = readdirSync('migrations').sort();
    const apply = async (names: string[]) => {
      for (const name of names)
        await run(
          readFileSync(`migrations/${name}`, 'utf8')
            .replace(/^\s*--.*$/gm, '')
            .split(';')
            .filter((text) => text.trim()),
        );
    };
    await apply(files.filter((name) => name.slice(0, 4) <= SEED_AT));
    await run(SEED);
    // Una categoria con soli accrediti: la 0024 la riconosce come di entrate.
    await run([
      "INSERT INTO categories (id, name) VALUES ('affitti', 'Affitti incassati')",
      "INSERT INTO transactions (id, date, description, amount, account_id, category_id, created_by) VALUES ('t8', '2026-12-30', 'Affitto incassato', 10000, 'a', 'affitti', 'm'), ('t9', '2026-12-30', 'Spesa', -10000, 'a', 'prova-figlia', 'm')",
    ]);
    const before = await snapshot();
    // Ogni tabella ha almeno una riga: nessuna modifica passa inosservata.
    expect(Object.values(before).every((count) => count > 0)).toBe(true);

    await apply(files.filter((name) => name.slice(0, 4) > SEED_AT));
    expect(await snapshot()).toMatchObject(before);
    expect(await total()).toBe(150000);
    // Gli accessi alle banche passano alle tabelle nuove, con il loro conto.
    expect(
      await db
        .prepare(
          `SELECT l.member_id, l.own_app, b.account_id,
              (SELECT debit_account_id FROM accounts WHERE id = 'b') AS debit
            FROM bank_logins l JOIN bank_login_accounts b ON b.login_id = l.id`,
        )
        .first(),
    ).toEqual({ member_id: 'm', own_app: 0, account_id: 'a', debit: 'a' });
    // Di entrate: «Entrate» e chi ha avuto solo accrediti. Le altre di spesa.
    const income = await db
      .prepare(`SELECT id FROM categories WHERE income = 1 ORDER BY id`)
      .all<{ id: string }>();
    expect(income.results.map((row) => row.id)).toEqual(['affitti', 'entrate']);
    const broken = await db.prepare('PRAGMA foreign_key_check').all();
    expect(broken.results).toEqual([]);
  } finally {
    await dispose();
  }
});

it('rifiuta migrazioni modificate, fuori ordine o distruttive', () => {
  const before = { '0001_a.sql': 'CREATE TABLE a (id TEXT);' };
  const problems = (added: Record<string, string>) =>
    migrationProblems(before, { ...before, ...added });
  expect(
    problems({ '0002_b.sql': 'ALTER TABLE a ADD COLUMN b TEXT;' }),
  ).toEqual([]);
  expect(problems({ '0002_b.sql': '-- drop table a\nSELECT 1;' })).toEqual([]);
  expect(problems({ '0001_a.sql': 'CREATE TABLE a (x TEXT);' })).toHaveLength(
    1,
  );
  expect(problems({ '0003_b.sql': 'SELECT 1;' })).toHaveLength(1);
  expect(problems({ '0002_b.sql': 'DROP TABLE a;' })).toHaveLength(1);
  expect(problems({ '0002_b.sql': 'delete\n from a;' })).toHaveLength(1);
  expect(
    problems({ '0002_b.sql': '-- irreversibile: doppione\nDROP TABLE a;' }),
  ).toEqual([]);
  expect(migrationProblems(before, {})).toHaveLength(1);
});

it('riconosce segreti e dati personali', () => {
  const found = (text: string, path = 'a.ts') => privateData(path, text).length;
  // Composti a pezzi, così questo file supera il suo stesso controllo.
  expect(found(['-----BEGIN PRIVATE KEY', '-----\nMIIabc'].join(''))).toBe(1);
  expect(found(`ghp_${'a'.repeat(36)}`)).toBe(1);
  expect(found(`cfast_${'a'.repeat(48)}`)).toBe(1);
  expect(found(['mario.rossi', 'posta.it'].join('@'))).toBe(1);
  expect(found(['IT60X0542811101', '000000123456'].join(''))).toBe(1);
  expect(found('', 'movimenti.xlsx')).toBe(1);
  expect(found('', '.dev.vars')).toBe(1);
  // Una copia del database, comunque si chiami e dovunque stia.
  expect(found('', 'backup.sql')).toBe(1);
  expect(found('', 'docs/copia-di-oggi.SQL')).toBe(1);
  expect(found('', 'migrations/vecchie/0001_a.sql')).toBe(1);
  expect(found('', 'cash.sqlite')).toBe(1);
  expect(found('', 'migrations/0001_schema.sql')).toBe(0);
  expect(found('anna@example.com', '.dev.vars.example')).toBe(0);
});
