/**
 * Avvia Cash compilato nel motore di Cloudflare e lo apre in un browser vero.
 *
 *   npm run build && npm run smoke
 */
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { chromium } from 'playwright-core';

const state = mkdtempSync(join(tmpdir(), 'cash-smoke-'));
const servers: ChildProcess[] = [];
const env = { ...process.env, CI: 'true', WRANGLER_SEND_METRICS: 'false' };

function check(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

async function start(entry: string, port: number, ...extra: string[]) {
  let output = '';
  const server = spawn(
    process.execPath,
    [
      'node_modules/wrangler/bin/wrangler.js',
      'dev',
      entry,
      // Senza account: Workers AI non si può imitare sul computer.
      '--local',
      '--infer-origin-from-routes=false',
      `--port=${port}`,
      '--inspector-port=0',
      `--persist-to=${state}`,
      ...extra,
    ],
    { env, detached: true, stdio: ['ignore', 'pipe', 'pipe'] },
  );
  servers.push(server);
  for (const stream of [server.stdout, server.stderr])
    stream.on('data', (chunk) => (output += chunk));
  const origin = `http://localhost:${port}`;
  for (let attempt = 0; attempt < 120; attempt++) {
    if (server.exitCode !== null) break;
    try {
      await fetch(origin);
      return origin;
    } catch {
      await sleep(500);
    }
  }
  throw new Error(`${entry} non parte.\n${output}`);
}

/** Il Worker che si pubblica non fa entrare nessuno senza Access. */
async function closed(origin: string) {
  for (const path of ['/', '/api/bootstrap', '/api/health']) {
    const { status } = await fetch(origin + path);
    check(status === 401, `${path} risponde ${status} invece di 401.`);
  }
}

async function usable(origin: string) {
  const browser = await chromium.launch(
    process.env.CHROMIUM_PATH
      ? { executablePath: process.env.CHROMIUM_PATH }
      : { channel: 'chrome' },
  );
  try {
    const page = await browser.newPage({
      viewport: { width: 390, height: 844 },
      locale: 'it-IT',
    });
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    page.on('console', (message) => {
      if (message.type() === 'error') errors.push(message.text());
    });
    page.on('response', (response) => {
      if (response.status() >= 400)
        errors.push(`${response.status()} ${response.url()}`);
    });

    await page.goto(origin);
    const today = new Date().toISOString().slice(0, 10);
    await page.evaluate(async (date) => {
      const post = async (path: string, body: object) => {
        const response = await fetch(`/api/${path}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        });
        if (!response.ok) throw new Error(`${path}: ${response.status}`);
      };
      await post('accounts', {
        name: 'Conto di prova',
        kind: 'bank',
        bank: null,
        ownerId: null,
        openingBalance: 100_00,
        archived: false,
      });
      const { accounts } = (await (await fetch('/api/bootstrap')).json()) as {
        accounts: { id: string }[];
      };
      await post('transactions', {
        date,
        description: 'Spesa di prova',
        amount: -12_34,
        accountId: accounts[0]!.id,
        categoryId: null,
        paidBy: null,
        notes: '',
        excluded: false,
      });
    }, today);

    const sections: [path: string, text: string][] = [
      ['/', 'Conto di prova'],
      ['/movimenti', 'Spesa di prova'],
      ['/analisi', 'Analisi'],
      ['/patrimonio', 'Patrimonio nel tempo'],
      ['/budget', 'Budget'],
      ['/scadenze', 'Scadenze'],
      ['/conti', 'Conto di prova'],
      ['/categorie', 'Categorie'],
      ['/famiglia', 'demo@example.com'],
      ['/notifiche', 'Promemoria'],
      ['/altro', 'Altro'],
    ];
    for (const [path, text] of sections) {
      await page.goto(origin + path);
      await page
        .getByText(text)
        .filter({ visible: true })
        .first()
        .waitFor({ timeout: 15_000 })
        .catch(() => {
          throw new Error(`${path}: non compare «${text}».`);
        });
    }
    check(!errors.length, `Errori nel browser:\n${errors.join('\n')}`);
  } finally {
    await browser.close();
  }
}

try {
  const migrated = spawnSync(
    process.execPath,
    [
      'node_modules/wrangler/bin/wrangler.js',
      'd1',
      'migrations',
      'apply',
      'DB',
      '--local',
      `--persist-to=${state}`,
    ],
    { env, encoding: 'utf8' },
  );
  check(migrated.status === 0, migrated.stdout + migrated.stderr);
  // Uno alla volta: condividono la cartella del database.
  await closed(await start('worker/index.ts', 8791));
  await usable(
    await start(
      'worker/dev.ts',
      8792,
      '--var=DEV_BYPASS_ACCESS_EMAIL:demo@example.com',
    ),
  );
  console.log(
    'Cash si avvia, è chiuso agli estranei e tutte le sezioni si aprono.',
  );
} finally {
  for (const { pid } of servers)
    try {
      process.kill(-pid!, 'SIGTERM');
    } catch {
      // Già terminato.
    }
  await sleep(500);
  rmSync(state, { recursive: true, force: true });
}
