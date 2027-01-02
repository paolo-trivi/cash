import { DatabaseSync } from 'node:sqlite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  inspect,
  load,
  readMigrations,
  restorable,
} from '../scripts/backup-check';
import type { Env } from '../worker/env';
import { testEnv } from './helpers';

const migrations = readMigrations('migrations');
/** Una nota che mette alla prova chi scrive e rilegge il file. */
const NOTE = "prima riga\nseconda; con l’apostrofo d'epoca";
let env: Env;
let dispose: () => Promise<void>;
/** Il file che produce `wrangler d1 export`, con dati inventati. */
let dump: string;

beforeAll(async () => {
  ({ env, dispose } = await testEnv());
  const run = (sql: string, ...values: unknown[]) =>
    env.DB.prepare(sql)
      .bind(...values)
      .run();
  // Wrangler tiene qui l'elenco delle migrazioni applicate.
  await run(
    'CREATE TABLE d1_migrations (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT UNIQUE, applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP NOT NULL)',
  );
  for (const { name } of migrations)
    await run('INSERT INTO d1_migrations (name) VALUES (?)', name);
  await run(
    "INSERT INTO members (id, email, name) VALUES ('m', 'anna@example.com', 'Anna Segreta')",
  );
  await run(`INSERT INTO accounts (id, name, kind, opening_balance, position)
    VALUES ('a', 'Conto Riservato', 'bank', 100000, 1),
      ('b', 'Libretto Nascosto', 'savings', 0, 2)`);
  await run(`INSERT INTO recurring (id, description, amount, account_id,
      frequency, next_date, anchor_day)
    VALUES ('s', 'Affitto Privato', -50000, 'a', 'monthly', '2027-01-31', 31)`);
  await run(
    `INSERT INTO transactions (id, date, description, amount, account_id,
        created_by, recurring_id, transfer_id, notes)
      VALUES ('t1', '2026-12-31', 'Affitto Privato', -50000, 'a', 'm', 's', NULL, ?1),
        ('t2', '2026-12-30', 'Giroconto', -20000, 'a', 'm', NULL, 'g', ''),
        ('t3', '2026-12-30', 'Giroconto', 20000, 'b', 'm', NULL, 'g', '')`,
    NOTE,
  );
  const rows = await env.DB.prepare('PRAGMA miniflare_d1_export(?,?,?);')
    .bind(0, 0)
    .raw<string[]>();
  dump = rows[0]!.join('\n');
});
afterAll(() => dispose());

const tables = (db: DatabaseSync) =>
  (
    db
      .prepare(
        `SELECT name FROM sqlite_schema WHERE type = 'table'
          AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '\\_cf\\_%' ESCAPE '\\'
          ORDER BY name`,
      )
      .all() as { name: string }[]
  ).map((row) => row.name);
const rows = (db: DatabaseSync, table: string) =>
  db.prepare(`SELECT * FROM "${table}" ORDER BY 1`).all();
/** Il file senza le righe che contengono il testo. */
const without = (text: string) =>
  dump
    .split('\n')
    .filter((line) => !line.includes(text))
    .join('\n');

describe('copia di sicurezza', () => {
  it('si ricarica con tutte le righe, a capo e apostrofi compresi', async () => {
    const db = load(dump);
    const list = tables(db);
    expect(list).toContain('transactions');
    for (const table of list) {
      const { results } = await env.DB.prepare(
        `SELECT * FROM "${table}" ORDER BY 1`,
      ).all();
      expect(rows(db, table), table).toEqual(results);
    }
    expect(
      db.prepare("SELECT notes FROM transactions WHERE id = 't1'").get(),
    ).toEqual({ notes: NOTE });

    const report = inspect(db, migrations);
    expect(report.problems).toEqual([]);
    expect(report.warnings).toEqual([]);
    const text = report.lines.join('\n');
    expect(text).toContain('transactions: 3');
    // 1.000,00 di partenza, meno l'affitto e il giroconto.
    expect(text).toMatch(/Conto 1 \(Conto corrente\): 300,00\s€, 2 movimenti/);
    expect(text).toMatch(/Conto 2 \(Risparmi\): 200,00\s€, 1 movimenti/);
    // Il resoconto si può incollare in una richiesta di aiuto: niente dati.
    for (const secret of ['Riservato', 'Nascosto', 'Segreta', 'Privato', '@'])
      expect(text).not.toContain(secret);
    db.close();
  });

  it('così com’è non entra in un database vuoto; il file per il ripristino sì', () => {
    // È il motivo per cui esiste `--ripristino`. Se un giorno il file di
    // wrangler si caricasse da solo, questo test lo dice e il passaggio si toglie.
    const strict = new DatabaseSync(':memory:');
    expect(() => strict.exec(`BEGIN;\n${dump}\n;COMMIT;`)).toThrow();
    strict.close();

    const db = load(dump);
    const { sql, warnings } = restorable(db);
    expect(warnings).toEqual([]);
    const again = new DatabaseSync(':memory:');
    again.exec(`BEGIN;\n${sql}COMMIT;`);
    for (const table of tables(db))
      expect(rows(again, table), table).toEqual(rows(db, table));
    expect(again.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
    expect(inspect(again, migrations).problems).toEqual([]);
    // Un'istruzione per riga: gli a capo dei dati non spezzano il file.
    expect(sql.split('\n').filter((line) => line.includes('seconda'))).toEqual([
      expect.stringContaining('prima riga'),
    ]);
    db.close();
    again.close();
  });

  it('riconosce un file tagliato', () => {
    // A metà di una riga non si legge proprio.
    const cut = dump.slice(0, dump.indexOf('Affitto Privato') + 4);
    expect(() => load(cut)).toThrow(/incompleto/);
    // Tagliato fra due istruzioni si legge, ma mancano gli indici in fondo.
    const db = load(dump.slice(0, dump.search(/\nCREATE (UNIQUE )?INDEX/)));
    expect(inspect(db, migrations).problems).toEqual([
      expect.stringMatching(/Mancano \d+ indici/),
    ]);
    db.close();
    // Un messaggio d'errore non deve mai riportare i dati.
    try {
      load(`${dump}\nINSERT INTO accounts VALUES ('Dato Segreto`);
    } catch (cause) {
      expect(String(cause)).not.toContain('Segreto');
    }
  });

  it('segnala righe orfane e trasferimenti a metà', () => {
    // Il movimento resta, il conto a cui appartiene no.
    const orphan = load(without("VALUES('b',"));
    expect(inspect(orphan, migrations).problems).toEqual([
      expect.stringMatching(/^transactions: 1 righe rimandano/),
    ]);
    orphan.close();
    const half = load(without("VALUES('t3',"));
    const report = inspect(half, migrations);
    expect(report.problems).toEqual([]);
    expect(report.warnings).toEqual([
      expect.stringMatching(/^1 trasferimenti non hanno due lati/),
    ]);
    half.close();
  });

  it('dice se la copia è più vecchia del codice, o se non torna con le migrazioni', () => {
    const last = migrations.at(-1)!.name;
    const older = load(without(`'${last}'`));
    // Le colonne dell'ultima migrazione ci sono comunque: basta l'avviso.
    expect(inspect(older, migrations)).toMatchObject({
      problems: [],
      warnings: [expect.stringContaining(last)],
    });
    older.close();
    const gap = load(without(`'${migrations[3]!.name}'`));
    expect(inspect(gap, migrations).problems).toEqual([
      'Nella copia manca una migrazione in mezzo alle altre.',
    ]);
    gap.close();
    // Un file di SQLite qualunque, senza l'elenco che tiene wrangler.
    const other = load(dump.replaceAll('d1_migrations', 'altro_elenco'));
    expect(inspect(other, migrations).problems).toEqual([
      expect.stringContaining('Manca l’elenco delle migrazioni'),
    ]);
    other.close();
  });
});
