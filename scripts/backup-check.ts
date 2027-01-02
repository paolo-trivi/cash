/**
 * Controlla che una copia di sicurezza del database si possa davvero ricaricare.
 *
 *   npm run backup:check -- backup.sql [--ripristino backup-ripristino.sql]
 *
 * Lavora in memoria: non usa la rete né Cloudflare e non tocca nessun database.
 * Il resoconto non contiene nomi, descrizioni o email: solo numeri e tipi.
 *
 * Con `--ripristino` scrive un secondo file con gli stessi dati in un ordine
 * che si ricarica: quello di `wrangler d1 export` crea le tabelle nell'ordine
 * in cui sono nate, e un movimento può arrivare prima della tabella a cui si
 * riferisce.
 */
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';

export interface Migration {
  name: string;
  sql: string;
}
export interface Report {
  lines: string[];
  warnings: string[];
  problems: string[];
}

/** Il messaggio di SQLite può citare i dati: a schermo va solo questa frase. */
const UNREADABLE = 'Il file è incompleto o non è una copia di Cash.';
/** Oltre questa misura D1 può rifiutare una singola istruzione. */
const MAX_STATEMENT = 100 * 1024;
const KINDS: Record<string, string> = {
  bank: 'Conto corrente',
  card: 'Carta',
  cash: 'Contanti',
  savings: 'Risparmi',
  investment: 'Investimento',
  loan: 'Mutuo o prestito',
};
const eur = (cents: number) =>
  new Intl.NumberFormat('it-IT', { style: 'currency', currency: 'EUR' }).format(
    cents / 100,
  );
const id = (name: string) => `"${name.replace(/"/g, '""')}"`;

type Row = Record<string, string | number | null>;
const all = (db: DatabaseSync, sql: string) => db.prepare(sql).all() as Row[];
const names = (db: DatabaseSync, sql: string) =>
  all(db, sql).map((row) => String(row.name));
/** Le tabelle di Cash: non quelle interne di SQLite o di Cloudflare. */
const TABLES = `SELECT name, sql FROM sqlite_schema WHERE type = 'table'
  AND name NOT LIKE 'sqlite\\_%' ESCAPE '\\' AND name NOT LIKE '\\_cf\\_%' ESCAPE '\\'
  ORDER BY rowid`;
const INDEXES = `SELECT name, sql FROM sqlite_schema
  WHERE type IN ('index', 'trigger', 'view') AND sql IS NOT NULL ORDER BY rowid`;

/**
 * Carica la copia in un database in memoria. Le chiavi esterne si controllano
 * dopo: nel file le tabelle non sono nell'ordine giusto per farlo subito.
 */
export function load(sql: string): DatabaseSync {
  const db = new DatabaseSync(':memory:', {
    enableForeignKeyConstraints: false,
  });
  try {
    db.exec(`BEGIN;\n${sql}\n;COMMIT;`);
  } catch {
    db.close();
    throw new Error(UNREADABLE);
  }
  return db;
}

/** Com'è fatto un database con queste migrazioni, senza dati. */
function shape(migrations: Migration[]) {
  const db = new DatabaseSync(':memory:');
  for (const { sql } of migrations) db.exec(sql);
  const found = describe(db);
  db.close();
  return found;
}
function describe(db: DatabaseSync) {
  const tables = new Map(
    names(db, TABLES).map((table) => [
      table,
      names(db, `PRAGMA table_info(${id(table)})`),
    ]),
  );
  return { tables, indexes: new Set(names(db, INDEXES)) };
}

/** Quello che si può dire della copia senza mostrare i dati che contiene. */
export function inspect(db: DatabaseSync, migrations: Migration[]): Report {
  const report: Report = { lines: [], warnings: [], problems: [] };
  const { lines, warnings, problems } = report;

  if (all(db, 'PRAGMA integrity_check')[0]?.integrity_check !== 'ok')
    problems.push('Il database ricaricato non è integro.');
  const orphans = new Map<string, number>();
  for (const row of all(db, 'PRAGMA foreign_key_check'))
    orphans.set(String(row.table), (orphans.get(String(row.table)) ?? 0) + 1);
  for (const [table, count] of orphans)
    problems.push(
      `${table}: ${count} righe rimandano a qualcosa che nel file non c’è.`,
    );

  const found = describe(db);
  if (!found.tables.has('d1_migrations')) {
    problems.push(
      'Manca l’elenco delle migrazioni: non è una copia fatta con «wrangler d1 export».',
    );
    return report;
  }
  const applied = names(db, 'SELECT name FROM d1_migrations ORDER BY name');
  const known = migrations.map((item) => item.name);
  const unknown = applied.filter((name) => !known.includes(name));
  if (unknown.length)
    problems.push(
      `La copia ha migrazioni che questa versione di Cash non conosce: ${unknown.join(', ')}. Usa una versione più recente del codice.`,
    );
  else if (applied.some((name, index) => name !== known[index]))
    problems.push('Nella copia manca una migrazione in mezzo alle altre.');
  else if (applied.length < known.length)
    warnings.push(
      `La copia è più vecchia del codice: dopo il ripristino vanno applicate ${known.slice(applied.length).join(', ')}.`,
    );
  if (problems.length) return report;

  // Gli indici sono in fondo al file: se mancano, il file è stato tagliato.
  const expected = shape(migrations.slice(0, applied.length));
  for (const [table, columns] of expected.tables) {
    const present = found.tables.get(table);
    if (!present) problems.push(`Manca la tabella ${table}.`);
    else if (columns.some((column) => !present.includes(column)))
      problems.push(`Alla tabella ${table} mancano delle colonne.`);
  }
  const missing = [...expected.indexes].filter(
    (name) => !found.indexes.has(name),
  );
  if (missing.length)
    problems.push(
      `Mancano ${missing.length} indici: il file è stato tagliato prima della fine.`,
    );
  if (problems.length) return report;

  lines.push(`Migrazioni applicate: ${applied.length} di ${known.length}.`);
  lines.push('Righe per tabella:');
  for (const table of [...found.tables.keys()].sort()) {
    if (table === 'd1_migrations') continue;
    const count = all(db, `SELECT count(*) AS n FROM ${id(table)}`)[0]!.n;
    lines.push(`  ${table}: ${count}`);
  }

  try {
    // Lo stesso calcolo e lo stesso ordine della schermata Conti.
    const accounts = all(
      db,
      `SELECT a.kind, a.archived, count(t.id) AS count,
          a.opening_balance + ifnull(sum(t.amount), 0) AS balance
        FROM accounts a LEFT JOIN transactions t ON t.account_id = a.id
        GROUP BY a.id ORDER BY a.archived, a.position, a.name`,
    );
    if (!accounts.length) warnings.push('La copia non contiene conti.');
    else if (!accounts.some((row) => Number(row.count)))
      warnings.push('La copia non contiene movimenti.');
    lines.push('Saldi, nell’ordine della schermata Conti:');
    accounts.forEach((row, index) =>
      lines.push(
        `  Conto ${index + 1} (${KINDS[String(row.kind)] ?? row.kind}${row.archived ? ', archiviato' : ''}): ${eur(Number(row.balance))}, ${row.count} movimenti`,
      ),
    );
    const broken = all(
      db,
      `SELECT transfer_id FROM transactions WHERE transfer_id IS NOT NULL
        GROUP BY transfer_id HAVING count(*) <> 2 OR sum(amount) <> 0
          OR count(DISTINCT account_id) <> 2`,
    ).length;
    if (broken)
      warnings.push(
        `${broken} trasferimenti non hanno due lati opposti su conti diversi: erano così anche nel database.`,
      );
  } catch {
    warnings.push(
      'Non riesco a calcolare i saldi: la copia è di una versione troppo vecchia.',
    );
  }
  return report;
}

function literal(value: unknown): string {
  if (value === null) return 'NULL';
  if (typeof value === 'number' || typeof value === 'bigint')
    return String(value);
  if (value instanceof Uint8Array)
    return `X'${Buffer.from(value).toString('hex')}'`;
  // Un'istruzione per riga, come nel file di wrangler: gli a capo si riscrivono.
  const text = String(value);
  let quoted = `'${text.replace(/'/g, "''").replace(/\n/g, '\\n').replace(/\r/g, '\\r')}'`;
  if (text.includes('\r')) quoted = `replace(${quoted},'\\r',char(13))`;
  if (text.includes('\n')) quoted = `replace(${quoted},'\\n',char(10))`;
  return quoted;
}

/**
 * Gli stessi dati, in un ordine che si ricarica in un database vuoto: prima
 * tutte le tabelle, poi le righe, poi gli indici. Prima di restituirlo lo prova
 * con le chiavi esterne accese e confronta il numero di righe.
 */
export function restorable(db: DatabaseSync): {
  sql: string;
  warnings: string[];
} {
  const tables = all(db, TABLES);
  const out = ['PRAGMA defer_foreign_keys=TRUE;'];
  for (const table of tables) out.push(`${table.sql};`);
  const counts = new Map<string, number>();
  let large = 0;
  for (const table of tables) {
    const name = String(table.name);
    const columns = names(db, `PRAGMA table_info(${id(name)})`);
    const rows = all(db, `SELECT * FROM ${id(name)}`);
    counts.set(name, rows.length);
    for (const row of rows) {
      const statement = `INSERT INTO ${id(name)} (${columns.map(id).join(',')}) VALUES(${columns.map((column) => literal(row[column])).join(',')});`;
      if (statement.length > MAX_STATEMENT) large++;
      out.push(statement);
    }
  }
  for (const row of all(db, INDEXES)) out.push(`${row.sql};`);
  const sql = `${out.join('\n')}\n`;

  const again = new DatabaseSync(':memory:');
  try {
    again.exec(`BEGIN;\n${sql}COMMIT;`);
    for (const [name, count] of counts)
      if (all(again, `SELECT count(*) AS n FROM ${id(name)}`)[0]!.n !== count)
        throw new Error();
    if (all(again, 'PRAGMA foreign_key_check').length) throw new Error();
  } catch {
    throw new Error(
      'Il file per il ripristino non si ricarica: non lo scrivo. La copia ha dati che non tornano fra loro.',
    );
  } finally {
    again.close();
  }
  return {
    sql,
    warnings: large
      ? [
          `${large} righe superano i 100 KB: Cloudflare potrebbe rifiutarle. Di solito sono pagine di storico bancario non ancora lette, che si possono rifare.`,
        ]
      : [],
  };
}

export function readMigrations(directory: string): Migration[] {
  return readdirSync(directory)
    .filter((name) => name.endsWith('.sql'))
    .sort()
    .map((name) => ({
      name,
      sql: readFileSync(`${directory}/${name}`, 'utf8'),
    }));
}

function main(args: string[]) {
  const [file, option, output] = args;
  if (!file || (option && (option !== '--ripristino' || !output))) {
    console.error(
      'Uso: npm run backup:check -- backup.sql [--ripristino backup-ripristino.sql]',
    );
    process.exitCode = 1;
    return;
  }
  let db: DatabaseSync;
  try {
    db = load(readFileSync(file, 'utf8'));
  } catch (cause) {
    console.error(
      `❌ ${cause instanceof Error && cause.message === UNREADABLE ? UNREADABLE : 'Non riesco a leggere il file.'}`,
    );
    process.exitCode = 1;
    return;
  }
  const report = inspect(db, readMigrations('migrations'));
  for (const line of report.lines) console.log(line);
  if (!report.problems.length && output)
    try {
      const { sql, warnings } = restorable(db);
      // Contiene tutti i dati: leggibile solo da chi lo crea, e mai sovrascritto.
      writeFileSync(output, sql, { flag: 'wx', mode: 0o600 });
      report.warnings.push(...warnings);
      console.log(
        `Scritto ${output}: contiene tutti i dati, cancellalo a lavoro finito.`,
      );
    } catch (cause) {
      report.problems.push(
        (cause as NodeJS.ErrnoException).code === 'EEXIST'
          ? `${output} esiste già: non lo sovrascrivo.`
          : cause instanceof Error && cause.message
            ? cause.message
            : 'Non riesco a scrivere il file per il ripristino.',
      );
    }
  db.close();
  for (const warning of report.warnings) console.warn(`⚠️  ${warning}`);
  for (const problem of report.problems) console.error(`❌ ${problem}`);
  if (report.problems.length) process.exitCode = 1;
  else
    console.log(
      'La copia si ricarica. Confronta i saldi qui sopra con quelli in Conti.',
    );
}

if (process.argv[1] === fileURLToPath(import.meta.url))
  main(process.argv.slice(2));
