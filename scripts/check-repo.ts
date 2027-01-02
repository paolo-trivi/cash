/**
 * Regole che un errore di distrazione non deve poter superare.
 *
 *   node scripts/check-repo.ts [commit di partenza]
 *
 * Con un commit di partenza controlla anche che le migrazioni già unite non
 * cambino e che quelle nuove vengano dopo.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export type Files = Record<string, string>;

const DESTRUCTIVE =
  /\bDROP\s+(TABLE|COLUMN)\b|\bDELETE\s+FROM\b|\bRENAME\s+(TO|COLUMN)\b|\bREPLACE\s+INTO\b/i;
const NAME = /^(\d{4})_[a-z0-9_]+\.sql$/;

export function migrationProblems(before: Files, after: Files): string[] {
  const problems: string[] = [];
  Object.keys(after)
    .sort()
    .forEach((name, index) => {
      const number = NAME.exec(name)?.[1];
      if (!number || Number(number) !== index + 1)
        problems.push(
          `${name}: il nome deve iniziare con ${String(index + 1).padStart(4, '0')}_ e usare lettere minuscole.`,
        );
    });
  for (const [name, sql] of Object.entries(before))
    if (after[name] !== sql)
      problems.push(
        `${name}: è già stata pubblicata e non si modifica. Aggiungi una migrazione nuova.`,
      );
  for (const [name, sql] of Object.entries(after)) {
    if (name in before) continue;
    const code = sql.replace(/--.*$/gm, '');
    if (DESTRUCTIVE.test(code) && !/^--\s*irreversibile:\s*\S/im.test(sql))
      problems.push(
        `${name}: elimina o rinomina dati. Se è voluto, scrivi in cima «-- irreversibile: motivo».`,
      );
  }
  return problems;
}

const SECRETS: [string, RegExp][] = [
  ['una chiave privata', /-----BEGIN [A-Z ]*PRIVATE KEY-----\s+[A-Za-z0-9+/]/],
  ['un token GitHub', /\b(gh[pousr]_[A-Za-z0-9]{36}|github_pat_\w{40,})/],
  ['un token Cloudflare', /\bcf(ast|ut|at|k)_[A-Za-z0-9]{40,}/],
  ['un token AWS', /\bAKIA[0-9A-Z]{16}\b/],
];
/** Indirizzi ammessi: inventati, oppure di servizi pubblici. */
const PUBLIC_EMAIL =
  /@((\w[\w.-]*\.)?example(\.com)?|male\.example|paypal\.it(\.example)?|google\.com|y\.it|anthropic\.com)$/i;

const validIban = (iban: string) =>
  [...(iban.slice(4) + iban.slice(0, 4))]
    .map((char) => parseInt(char, 36))
    .join('')
    .split('')
    .reduce((rest, digit) => (rest * 10 + Number(digit)) % 97, 0) === 1;

export function privateData(path: string, text: string): string[] {
  if (
    /\.(xlsx|csv|pem|p12|key|sqlite3?|db)$|(^|\/)\.(dev\.vars|env)(?!.*example)/i.test(
      path,
    ) ||
    // Una copia del database aggiunta a forza contiene tutti i dati.
    (/\.sql$/i.test(path) && !/^migrations\/[^/]+\.sql$/.test(path))
  )
    return [`${path}: questo tipo di file non va nel repository.`];
  const problems = SECRETS.filter(([, pattern]) => pattern.test(text)).map(
    ([what]) => `${path}: sembra contenere ${what}.`,
  );
  for (const [iban] of text.matchAll(/\bIT\d{2}[A-Z]\d{10}[A-Z0-9]{12}\b/g))
    if (validIban(iban)) problems.push(`${path}: contiene un IBAN valido.`);
  if (path !== 'package-lock.json')
    for (const [email] of text.matchAll(
      /[\w.%+-]+@[\w-]+(\.[\w-]+)*\.[a-z]{2,}\b/gi,
    ))
      if (!PUBLIC_EMAIL.test(email))
        problems.push(`${path}: contiene un indirizzo email vero.`);
  return problems;
}

const git = (...args: string[]) =>
  execFileSync('git', args, { encoding: 'utf8', maxBuffer: 1 << 28 });
const isText = (path: string) =>
  !/\.(png|webp|jpe?g|ico|ttf|woff2?)$/i.test(path);

function main(base: string | undefined) {
  const tracked = git('ls-files', '-z').split('\0').filter(Boolean);
  const problems = tracked.flatMap((path) =>
    privateData(path, isText(path) ? readFileSync(path, 'utf8') : ''),
  );
  const pick = (paths: string[], read: (path: string) => string) =>
    Object.fromEntries(
      paths
        .filter((path) => path.startsWith('migrations/'))
        .map((path) => [path.slice('migrations/'.length), read(path)]),
    );
  const before = base
    ? pick(
        git('ls-tree', '-r', '--name-only', '-z', base, 'migrations/')
          .split('\0')
          .filter(Boolean),
        (path) => git('show', `${base}:${path}`),
      )
    : {};
  const after = pick(tracked, (path) => readFileSync(path, 'utf8'));
  // Senza un punto di partenza le migrazioni sono tutte già pubblicate.
  problems.push(...migrationProblems(base ? before : after, after));

  for (const problem of problems) console.error(`❌ ${problem}`);
  if (problems.length) process.exitCode = 1;
  else console.log('Migrazioni e dati personali: tutto a posto.');
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main(process.argv[2]);
