/**
 * Pubblicazione di Cash, usata solo da GitHub Actions.
 *
 *   node scripts/deploy.ts plan       cosa cambierebbe, senza toccare nulla
 *   node scripts/deploy.ts deploy     prova la versione nuova, poi la usa
 *   node scripts/deploy.ts rollback   torna alla versione precedente
 *
 * I log di un repository pubblico li legge chiunque: qui non si stampano mai
 * valori delle variabili, dati della famiglia o risposte intere di Cloudflare.
 */
import { spawnSync } from 'node:child_process';
import {
  appendFileSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { unstable_readConfig as readConfig } from 'wrangler';

export type Settings = {
  worker: string;
  origin: string;
  databaseId: string;
  databaseName: string;
  crons: string[];
  /** Variabili dichiarate in wrangler.jsonc: le uniche ammesse in chiaro. */
  vars: string[];
  migrations: { name: string; sql: string }[];
};
type Binding = { name: string; type: string };
type Split = { version_id: string; percentage: number }[];

/** Tutto ciò che esce dallo script, sostituibile nei test. */
export type Tools = {
  api: <T>(method: string, path: string, body?: unknown) => Promise<T>;
  upload: () => Promise<string>;
  migrate: () => Promise<void>;
  request: (path: string, headers: Record<string, string>) => Promise<Response>;
  isLatest: () => boolean;
  log: (text: string) => void;
  summary: (markdown: string) => void;
  wait: () => Promise<unknown>;
  serviceToken: { id: string; secret: string };
};

export class Stop extends Error {}

const ATTEMPTS = 24;
const IRREVERSIBLE = /^--\s*irreversibile:/im;

export function deployer(settings: Settings, tools: Tools) {
  const { api, log } = tools;
  const script = `/workers/scripts/${settings.worker}`;
  const database = `/d1/database/${settings.databaseId}`;

  const query = async <T>(sql: string): Promise<T[]> =>
    (await api<{ results: T[] }[]>('POST', `${database}/query`, { sql }))[0]!
      .results;

  /** La versione che oggi riceve tutto il traffico, e quella prima. */
  async function live() {
    const { deployments } = await api<{ deployments: { versions: Split }[] }>(
      'GET',
      `${script}/deployments`,
    );
    const full = deployments.map(
      ({ versions }) =>
        versions.find(({ percentage }) => percentage === 100)?.version_id,
    );
    const current = full[0];
    if (!current)
      throw new Stop(
        'Il traffico è diviso fra due versioni: sistemalo dal pannello Cloudflare, poi riprova.',
      );
    return { current, previous: full.find((id) => id && id !== current) };
  }

  const bindings = async (version: string) =>
    (
      await api<{ resources: { bindings?: Binding[] } }>(
        'GET',
        `${script}/versions/${version}`,
      )
    ).resources.bindings ?? [];

  const route = (versions: Split, message: string) =>
    api('POST', `${script}/deployments`, {
      strategy: 'percentage',
      versions,
      annotations: { 'workers/message': message },
    });

  /** Il ritorno non deve fallire per un intoppo di rete. */
  async function restore(version: string) {
    for (let attempt = 1; ; attempt++)
      try {
        await route(
          [{ version_id: version, percentage: 100 }],
          'Ritorno automatico',
        );
        return;
      } catch {
        if (attempt === 5)
          throw new Stop(
            `RITORNO NON RIUSCITO: dal pannello Cloudflare rimetti al 100% la versione ${version}.`,
          );
        await tools.wait();
      }
  }

  async function pending() {
    const applied = (
      await query<{ name: string }>('SELECT name FROM d1_migrations')
    ).map(({ name }) => name);
    const known = settings.migrations.map(({ name }) => name);
    const unknown = applied.filter((name) => !known.includes(name));
    if (unknown.length)
      throw new Stop(
        `Il database ha migrazioni che non sono nel repository: ${unknown.join(', ')}.`,
      );
    return settings.migrations.filter(({ name }) => !applied.includes(name));
  }

  const health = (version?: string) =>
    tools.request('/api/health', {
      'CF-Access-Client-Id': tools.serviceToken.id,
      'CF-Access-Client-Secret': tools.serviceToken.secret,
      ...(version && {
        'Cloudflare-Workers-Version-Overrides': `${settings.worker}="${version}"`,
      }),
    });

  /** Aspetta che risponda proprio quella versione, sana, tre volte di fila. */
  async function healthy(version: string, override: boolean) {
    let good = 0;
    let last = 'nessuna risposta';
    for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
      if (attempt) await tools.wait();
      try {
        const response = await health(override ? version : undefined);
        const body = (await response.json().catch(() => null)) as {
          version?: string;
        } | null;
        const right = response.status === 200 && body?.version === version;
        good = right ? good + 1 : 0;
        last =
          response.status === 200 && !right
            ? 'risponde ancora un’altra versione'
            : `risposta ${response.status}`;
      } catch {
        good = 0;
        last = 'nessuna risposta';
      }
      if (good === 3) return;
    }
    throw new Stop(`Il controllo di salute non è passato: ${last}.`);
  }

  /** Senza credenziali non si deve entrare: né da Access né dal Worker. */
  async function closedToStrangers() {
    for (const path of ['/', '/api/bootstrap']) {
      const response = await tools.request(path, {});
      const login =
        response.status === 302 &&
        new URL(
          response.headers.get('Location') ?? '',
          settings.origin,
        ).hostname.endsWith('.cloudflareaccess.com');
      if (!login && ![401, 403].includes(response.status))
        throw new Stop(
          `${path} risponde ${response.status} a chi non ha fatto l’accesso.`,
        );
    }
  }

  /** Il token di servizio deve arrivare al Worker, o la prova è impossibile. */
  async function serviceTokenWorks() {
    const response = await health();
    const body = (await response.json().catch(() => null)) as {
      version?: unknown;
      error?: unknown;
    } | null;
    // Una versione che non conosce ancora il controllo risponde 401 da sé.
    const reached =
      (response.status === 200 && body?.version !== undefined) ||
      (response.status === 401 && body?.error === 'Accesso non autorizzato.');
    if (response.status === 500)
      log('Attenzione: la versione online non supera il controllo di salute.');
    else if (!reached)
      throw new Stop(
        'Access rifiuta il token di servizio: controlla che non sia scaduto e che la regola «Service Auth» sia nell’applicazione.',
      );
  }

  const rowCounts = async () => {
    const tables = await query<{ name: string }>(
      `SELECT name FROM sqlite_master WHERE type = 'table'
        AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '\\_cf\\_%' ESCAPE '\\'
        AND name <> 'd1_migrations'`,
    );
    const counts = new Map<string, number>();
    for (const { name } of tables) {
      const [row] = await query<{ n: number }>(
        `SELECT count(*) AS n FROM "${name}"`,
      );
      counts.set(name, row!.n);
    }
    return counts;
  };
  const brokenLinks = async () =>
    (await query('PRAGMA foreign_key_check')).length;

  async function migrate(todo: Settings['migrations']) {
    const { bookmark } = await api<{ bookmark: string }>(
      'GET',
      `${database}/time_travel/bookmark`,
    );
    if (!bookmark) throw new Stop('Manca il punto di ripristino del database.');
    tools.summary(
      `**Punto di ripristino del database**, prima delle migrazioni: \`${bookmark}\`\n\n` +
        'Solo se serve davvero (si perde tutto ciò che è stato registrato dopo):\n\n' +
        `\`\`\`sh\nnpx wrangler d1 time-travel restore ${settings.databaseName} --bookmark ${bookmark}\n\`\`\``,
    );
    log(`Punto di ripristino del database: ${bookmark}`);

    const before = await rowCounts();
    const brokenBefore = await brokenLinks();
    await tools.migrate();

    if ((await pending()).length)
      throw new Stop('Alcune migrazioni non risultano applicate.');
    if ((await brokenLinks()) > brokenBefore)
      throw new Stop('Dopo le migrazioni ci sono collegamenti interrotti.');
    if (!todo.some(({ sql }) => IRREVERSIBLE.test(sql))) {
      const after = await rowCounts();
      const poorer = [...before].filter(
        ([name, count]) => (after.get(name) ?? 0) < count,
      );
      if (poorer.length)
        throw new Stop(
          `Dopo le migrazioni mancano righe in: ${poorer.map(([name]) => name).join(', ')}.`,
        );
    }
    log(`Migrazioni applicate: ${todo.map(({ name }) => name).join(', ')}`);
  }

  async function checkReady() {
    const { current } = await live();
    const readable = (await bindings(current))
      .filter(({ type }) => type === 'plain_text' || type === 'json')
      .map(({ name }) => name)
      .filter((name) => !settings.vars.includes(name));
    if (readable.length)
      throw new Stop(
        `Queste variabili sono salvate in chiaro su Cloudflare: ${readable.join(', ')}. Vanno salvate come Secret.`,
      );
    await serviceTokenWorks();
    await closedToStrangers();
    return current;
  }

  return {
    async plan() {
      if (!tools.isLatest()) {
        log('main è già più avanti: pubblicherà l’esecuzione più recente.');
        return { proceed: false, approval: false };
      }
      await checkReady();
      const todo = await pending();
      if (!todo.length) log('Il database non cambia.');
      else
        tools.summary(
          `### Modifiche al database da approvare\n\n${todo
            .map(({ name, sql }) => `**${name}**\n\n\`\`\`sql\n${sql}\n\`\`\``)
            .join('\n\n')}`,
        );
      return { proceed: true, approval: todo.length > 0 };
    },

    async deploy(databaseApproved: boolean) {
      if (!tools.isLatest()) {
        log('main è già più avanti: pubblicherà l’esecuzione più recente.');
        return;
      }
      const old = await checkReady();
      const todo = await pending();
      if (todo.length && !databaseApproved)
        throw new Stop('Le modifiche al database non sono state approvate.');

      const next = await tools.upload();
      log(`Versione caricata, non ancora in uso: ${next}`);
      const kept = new Set((await bindings(next)).map(({ name }) => name));
      const lost = (await bindings(old)).filter(
        ({ name, type }) => type === 'secret_text' && !kept.has(name),
      );
      if (lost.length)
        throw new Stop(
          `La versione nuova perderebbe: ${lost.map(({ name }) => name).join(', ')}.`,
        );

      if (todo.length) await migrate(todo);

      // Da qui in poi, qualunque errore riporta tutto il traffico su `old`.
      try {
        await route(
          [
            { version_id: old, percentage: 100 },
            { version_id: next, percentage: 0 },
          ],
          'Prova della versione nuova',
        );
        await healthy(next, true);
        log('La versione nuova legge il database vero e risponde.');
        await route(
          [{ version_id: next, percentage: 100 }],
          `Pubblicazione ${process.env.GITHUB_SHA?.slice(0, 7) ?? ''}`.trim(),
        );
        await healthy(next, false);
        await closedToStrangers();
      } catch (cause) {
        await restore(old);
        tools.summary(
          `### ❌ Non pubblicata\n\nResta online la versione precedente, \`${old}\`.${
            todo.length
              ? ' Le migrazioni restano applicate: la versione precedente è stata provata con lo schema nuovo.'
              : ''
          }`,
        );
        throw cause;
      }

      const { schedules } = await api<{ schedules: { cron: string }[] }>(
        'GET',
        `${script}/schedules`,
      );
      const crons = schedules.map(({ cron }) => cron).sort();
      if (crons.join() !== [...settings.crons].sort().join()) {
        await api(
          'PUT',
          `${script}/schedules`,
          settings.crons.map((cron) => ({ cron })),
        );
        log('Orari automatici aggiornati.');
      }
      tools.summary(
        `### ✅ Pubblicata\n\nVersione \`${next}\`. La precedente era \`${old}\`.`,
      );
      log('Pubblicazione riuscita.');
    },

    async rollback(target?: string) {
      const { current, previous } = await live();
      const version = target || previous;
      if (!version) throw new Stop('Non c’è una versione precedente.');
      if (version === current) throw new Stop('Quella versione è già online.');
      await route(
        [{ version_id: version, percentage: 100 }],
        'Ritorno manuale',
      );
      if ((await live()).current !== version)
        throw new Stop('Cloudflare non conferma il ritorno.');
      await closedToStrangers();
      tools.summary(
        `### ↩️ Ritorno eseguito\n\nOnline \`${version}\`, al posto di \`${current}\`. Il database non è cambiato.`,
      );
      log('Ritorno eseguito.');
    },
  };
}

/** Le migrazioni nell'ordine in cui le applica Wrangler. */
export function readMigrations(directory: string): Settings['migrations'] {
  return readdirSync(directory)
    .filter((name) => name.endsWith('.sql'))
    .sort()
    .map((name) => ({
      name,
      sql: readFileSync(join(directory, name), 'utf8').trim(),
    }));
}

function required(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new Stop(`Manca ${name} nell’ambiente «production».`);
  return value;
}

/** Wrangler con l'uscita catturata: può contenere configurazione e variabili. */
function wrangler(args: string[], env: Record<string, string> = {}) {
  const result = spawnSync('npx', ['--no-install', 'wrangler', ...args], {
    encoding: 'utf8',
    env: { ...process.env, ...env, CI: 'true', WRANGLER_SEND_METRICS: 'false' },
  });
  if (result.status !== 0) {
    // Solo le righe d'errore: un confronto di configurazione non inizia così.
    const reasons = `${result.stdout}\n${result.stderr}`
      .split('\n')
      .filter((line) => /ERROR|\[code: \d+\]/.test(line))
      .map((line) => line.slice(0, 300));
    throw new Stop(`wrangler ${args[0]} non riuscito.\n${reasons.join('\n')}`);
  }
}

async function main(command: string | undefined) {
  const account = required('CLOUDFLARE_ACCOUNT_ID');
  const token = required('CLOUDFLARE_API_TOKEN');
  const serviceToken = {
    id: required('ACCESS_CLIENT_ID'),
    secret: required('ACCESS_CLIENT_SECRET'),
  };
  const config = readConfig({ config: 'wrangler.jsonc' });
  const [database] = config.d1_databases;
  const [firstRoute] = config.routes ?? [];
  const settings: Settings = {
    worker: config.name!,
    origin: `https://${typeof firstRoute === 'string' ? firstRoute : firstRoute!.pattern}`,
    databaseId: database!.database_id!,
    databaseName: database!.database_name!,
    crons: config.triggers.crons ?? [],
    vars: Object.keys(config.vars),
    migrations: readMigrations('migrations'),
  };

  const tools: Tools = {
    serviceToken,
    async api(method, path, body) {
      const response = await fetch(
        `https://api.cloudflare.com/client/v4/accounts/${account}${path}`,
        {
          method,
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json',
          },
          body: body === undefined ? undefined : JSON.stringify(body),
          signal: AbortSignal.timeout(30_000),
        },
      );
      const json = (await response.json().catch(() => null)) as {
        success: boolean;
        result: never;
        errors?: { code: number; message: string }[];
      } | null;
      if (!json?.success)
        throw new Stop(
          `Cloudflare ha rifiutato ${method} ${path} (${response.status}): ${
            json?.errors?.map(({ message }) => message).join('; ') ?? ''
          }`,
        );
      return json.result;
    },
    async upload() {
      const folder = mkdtempSync(join(tmpdir(), 'cash-'));
      try {
        const output = join(folder, 'output.ndjson');
        const sha = (process.env.GITHUB_SHA ?? 'locale').slice(0, 7);
        wrangler(
          ['versions', 'upload', '--tag', sha, '--message', `Commit ${sha}`],
          { WRANGLER_OUTPUT_FILE_PATH: output },
        );
        const id = readFileSync(output, 'utf8')
          .split('\n')
          .filter(Boolean)
          .map((line) => JSON.parse(line) as Record<string, string>)
          .find(({ type }) => type === 'version-upload')?.version_id;
        if (!id) throw new Stop('Cloudflare non ha creato la versione.');
        return id;
      } finally {
        rmSync(folder, { recursive: true, force: true });
      }
    },
    async migrate() {
      wrangler(['d1', 'migrations', 'apply', 'DB', '--remote']);
    },
    request: (path, headers) =>
      fetch(`${settings.origin}${path}`, {
        headers,
        redirect: 'manual',
        signal: AbortSignal.timeout(15_000),
      }),
    isLatest() {
      const { stdout, status } = spawnSync(
        'git',
        ['ls-remote', 'origin', 'refs/heads/main'],
        { encoding: 'utf8' },
      );
      if (status !== 0) throw new Stop('Non riesco a leggere main.');
      return stdout.split(/\s/)[0] === process.env.GITHUB_SHA;
    },
    log: (text) => console.log(text),
    summary(markdown) {
      const file = process.env.GITHUB_STEP_SUMMARY;
      if (file) appendFileSync(file, `${markdown}\n\n`);
    },
    wait: () => sleep(5000),
  };

  const run = deployer(settings, tools);
  if (command === 'plan') {
    const result = await run.plan();
    if (process.env.GITHUB_OUTPUT)
      appendFileSync(
        process.env.GITHUB_OUTPUT,
        `proceed=${result.proceed}\napproval=${result.approval}\n`,
      );
  } else if (command === 'deploy')
    await run.deploy(process.env.DATABASE_APPROVED === 'true');
  else if (command === 'rollback')
    await run.rollback(process.env.TARGET_VERSION?.trim());
  else throw new Stop('Uso: node scripts/deploy.ts plan|deploy|rollback');
}

if (process.argv[1] === fileURLToPath(import.meta.url))
  main(process.argv[2]).catch((cause: unknown) => {
    console.error(cause instanceof Stop ? `❌ ${cause.message}` : cause);
    process.exitCode = 1;
  });
