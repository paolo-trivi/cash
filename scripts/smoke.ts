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
import { chromium, type Page } from 'playwright-core';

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

/** Una richiesta a Cash dalla pagina aperta, con la sua stessa identità. */
const send = <T>(page: Page, method: string, path: string, body?: object) =>
  page.evaluate(
    async ({ method, path, body }) => {
      const response = await fetch(`/api/${path}`, {
        method,
        ...(body
          ? {
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify(body),
            }
          : {}),
      });
      if (!response.ok) throw new Error(`${path}: ${response.status}`);
      return (response.status === 204 ? undefined : await response.json()) as T;
    },
    { method, path, body },
  );
interface Listed {
  id: string;
  name: string;
  openingBalance: number;
  balance: number;
  count: number;
}
const accounts = async (page: Page) =>
  (await send<{ accounts: Listed[] }>(page, 'GET', 'bootstrap')).accounts;
const described = async (page: Page, description: string) =>
  (
    await send<{ description: string }[]>(
      page,
      'GET',
      'transactions?from=2000-01-01&to=2099-12-31',
    )
  ).filter((item) => item.description === description).length;
const movement = (accountId: string, date: string, extra: object) => ({
  date,
  accountId,
  categoryId: null,
  paidBy: null,
  notes: '',
  excluded: false,
  ...extra,
});

/**
 * I passaggi in cui un errore cambia i soldi o li mostra a chi non deve. Ogni
 * flusso legge saldi e conteggi prima e dopo: non dipende dagli altri.
 */
type Flow = (page: Page, origin: string, errors: string[]) => Promise<void>;

/** La risposta si perde dopo che Cash ha salvato: riprovando resta un movimento. */
const lostAnswer: Flow = async (page, origin, errors) => {
  await page.goto(origin);
  await page
    .getByRole('button', { name: 'Nuovo movimento' })
    .filter({ visible: true })
    .first()
    .click();
  const dialog = page.getByRole('dialog', { name: 'Nuovo movimento' });
  await dialog.getByLabel('Importo (€)').fill('7,77');
  await dialog.getByLabel('Descrizione').fill('Risposta persa');
  let lost = false;
  await page.route('**/api/transactions', async (route) => {
    if (lost || route.request().method() !== 'POST') return route.fallback();
    lost = true;
    // Il server riceve e salva; la risposta non arriva al browser.
    const reply = await route.fetch();
    check(
      reply.ok(),
      `Risposta persa: il salvataggio risponde ${reply.status()}.`,
    );
    await route.abort('connectionreset');
  });
  const save = dialog.getByRole('button', { name: 'Salva' });
  await save.click();
  await dialog.getByRole('alert').waitFor({ timeout: 15_000 });
  check(lost, 'Risposta persa: la richiesta non è passata di qui.');
  await save.click();
  await dialog.waitFor({ state: 'hidden', timeout: 15_000 });
  await page.unroute('**/api/transactions');
  const saved = await described(page, 'Risposta persa');
  check(saved === 1, `Risposta persa: i movimenti sono ${saved} invece di 1.`);
  // L'interruzione voluta lascia un errore di rete in console: solo quello.
  const index = errors.findIndex((text) => /ERR_CONNECTION_RESET/.test(text));
  check(index >= 0, 'Risposta persa: manca l’errore di rete atteso.');
  errors.splice(index, 1);
};

/** Cambiare solo il nome non riporta indietro il saldo, se nel frattempo è cambiato. */
const renameKeepsBalance: Flow = async (page, origin) => {
  const [before] = await accounts(page);
  check(before, 'Rinomina: manca il conto di prova.');
  await page.goto(`${origin}/conti`);
  await page.getByRole('button', { name: `Modifica ${before.name}` }).click();
  const dialog = page.getByRole('dialog', { name: 'Modifica conto' });
  await dialog.waitFor();
  // Con la finestra aperta arriva un movimento, come da un altro telefono.
  await send(page, 'POST', 'transactions', {
    ...movement(before.id, new Date().toISOString().slice(0, 10), {
      description: 'Arrivato nel frattempo',
      amount: -5_00,
    }),
  });
  await dialog.getByLabel('Nome', { exact: true }).fill('Conto rinominato');
  await dialog.getByRole('button', { name: 'Salva' }).click();
  await dialog.waitFor({ state: 'hidden', timeout: 15_000 });
  const after = (await accounts(page)).find((item) => item.id === before.id)!;
  check(after.name === 'Conto rinominato', 'Rinomina: il nome non è cambiato.');
  check(
    after.openingBalance === before.openingBalance,
    `Rinomina: il saldo iniziale è passato da ${before.openingBalance} a ${after.openingBalance}.`,
  );
  check(
    after.balance === before.balance - 5_00,
    `Rinomina: il saldo è ${after.balance} invece di ${before.balance - 5_00}.`,
  );
};

/** Lo stesso file importato due volte non aggiunge nulla e non sposta il saldo. */
const importTwice: Flow = async (page, origin) => {
  const [account] = await accounts(page);
  check(account, 'Importazione: manca il conto di prova.');
  const file = {
    name: 'cash-prova.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(
      [
        'Data;Descrizione;Importo;Conto',
        `03/01/2026;Importato uno;-10,00;${account.name}`,
        `04/01/2026;Importato due;-20,50;${account.name}`,
      ].join('\n'),
    ),
  };
  const run = async (added: number, present: number) => {
    await page.goto(`${origin}/movimenti`);
    await page.getByRole('button', { name: 'Altre azioni' }).click();
    await page.getByRole('button', { name: 'Importa', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Importa movimenti' });
    await dialog.getByLabel('File').setInputFiles(file);
    await dialog.getByRole('button', { name: 'Importa 2 movimenti' }).click();
    await page
      .getByText(`Aggiunti: ${added} moviment`)
      .first()
      .waitFor({ timeout: 15_000 })
      .catch(() => {
        throw new Error(`Importazione: non compare «Aggiunti: ${added}».`);
      });
    await page.getByText(`Già presenti: ${present}.`).first().waitFor();
  };
  await run(2, 0);
  const once = (await accounts(page)).find((item) => item.id === account.id)!;
  check(
    once.balance === account.balance - 30_50 &&
      once.count === account.count + 2,
    'Importazione: il primo file non ha aggiunto due movimenti.',
  );
  await run(0, 2);
  const twice = (await accounts(page)).find((item) => item.id === account.id)!;
  check(
    twice.balance === once.balance && twice.count === once.count,
    `Importazione ripetuta: saldo ${twice.balance} invece di ${once.balance}, ${twice.count} movimenti invece di ${once.count}.`,
  );
};

/** Con «Nascondi importi» non resta un solo importo a schermo, grafici compresi. */
const hiddenAmounts: Flow = async (page, origin) => {
  // Come testo: questo file si compila senza i tipi del browser.
  const euros = () =>
    page.evaluate<number>(`[
      document.body.textContent ?? '',
      ...[...document.querySelectorAll('[aria-label], [title]')].map(
        (item) =>
          (item.getAttribute('aria-label') ?? '') +
          ' ' +
          (item.getAttribute('title') ?? ''),
      ),
    ].filter((text) => /\\d\\s?€/.test(text)).length`);
  const open = async (path: string, text: string) => {
    await page.goto(origin + path);
    await page.getByText(text).filter({ visible: true }).first().waitFor();
    // Il dettaglio che compare passando sopra le colonne.
    const bars = page.getByRole('figure', {
      name: /^Entrate e uscite per mese/,
    });
    if (await bars.count()) await bars.first().hover();
    await page.locator('.recharts-bar-rectangle').first().waitFor();
  };
  const pages: [string, string][] = [
    ['/', 'Saldo di oggi'],
    ['/analisi', 'Entrate e uscite'],
  ];
  // La prova contraria: se gli importi non si vedessero mai, il controllo
  // qui sotto passerebbe a vuoto.
  for (const [path, text] of pages) {
    await open(path, text);
    check(await euros(), `Nascondi importi: in ${path} non vedo importi.`);
  }
  await page
    .getByRole('button', { name: 'Nascondi importi' })
    .filter({ visible: true })
    .first()
    .click();
  await page.getByRole('button', { name: 'Mostra importi' }).first().waitFor();
  const size = page.viewportSize()!;
  // Sul computer Analisi disegna anche il grafico dei flussi.
  for (const viewport of [size, { width: 1280, height: 900 }]) {
    await page.setViewportSize(viewport);
    for (const [path, text] of pages) {
      await open(path, text);
      const left = await euros();
      check(
        !left,
        `Nascondi importi: in ${path} a ${viewport.width} px restano ${left} importi.`,
      );
    }
  }
  await page.setViewportSize(size);
  await page.getByRole('button', { name: 'Mostra importi' }).first().click();
};

// --- Movimenti: inizio ---------------------------------------------------

/** Un movimento di due anni fa si trova scrivendone il nome, senza filtri. */
const findOldMovement: Flow = async (page, origin) => {
  const [account] = await accounts(page);
  check(account, 'Ricerca: manca il conto di prova.');
  const old = new Date();
  old.setUTCDate(1);
  old.setUTCMonth(old.getUTCMonth() - 26);
  await send(page, 'POST', 'transactions', {
    ...movement(account.id, old.toISOString().slice(0, 10), {
      description: 'Divano di due anni fa',
      amount: -500_00,
    }),
  });
  await page.goto(`${origin}/movimenti`);
  // Si parte dagli ultimi dodici mesi, e c'è scritto.
  await page
    .getByRole('button', { name: /^Periodo: Ultimi 12 mesi/ })
    .waitFor();
  await page.getByText('Spesa di prova').first().waitFor();
  const row = page.getByRole('button', { name: /Divano di due anni fa/ });
  check(!(await row.count()), 'Ricerca: il movimento vecchio si vede già.');
  const search = page.getByLabel('Cerca nei movimenti');
  await search.fill('divano');
  await row.waitFor({ timeout: 15_000 }).catch(() => {
    throw new Error('Ricerca: il movimento di due anni fa non si trova.');
  });
  await page.getByText('Cerco in tutti i periodi · 1 movimento').waitFor();
  // Un filtro in più può nasconderlo: la pagina propone di toglierlo.
  await page.goto(`${origin}/movimenti?tipo=eccezionali`);
  await search.fill('divano');
  await page.getByRole('button', { name: 'Togli i filtri' }).click();
  await row.waitFor();
  // Un periodo nell'indirizzo vale come prima, e si toglie con un tocco.
  const month = old.toISOString().slice(0, 7);
  await page.goto(`${origin}/movimenti?periodo=${month}`);
  await row.waitFor();
  await page.getByRole('button', { name: /^Togli il periodo/ }).click();
  await row.waitFor({ state: 'detached' });
};

/** Di un giroconto si chiede una volta sola, con pulsanti alti almeno 44 punti. */
const askTransferOnce: Flow = async (page, origin) => {
  const day = new Date().toISOString().slice(0, 10);
  const pair = await accounts(page).then(([account]) =>
    [-90_00, 90_00].map((amount, index) => ({
      ...movement(account!.id, day, { description: `Bonifico ${index}` }),
      id: `bonifico-${index}`,
      hintId: `bonifico-${1 - index}`,
      hintAccountId: account!.id,
      amount,
    })),
  );
  // La proposta nasce dalla banca: qui si finge solo la risposta.
  await page.route('**/api/transactions?*', (route) =>
    route.fulfill({ json: pair }),
  );
  await page.goto(`${origin}/movimenti`);
  await page.getByText('Bonifico 1').waitFor();
  for (const name of ['Unisci', 'Non lo è']) {
    const button = page.getByRole('button', { name, exact: true });
    const count = await button.count();
    check(count === 1, `Giroconto: «${name}» compare ${count} volte.`);
    const height = (await button.boundingBox())?.height ?? 0;
    check(height >= 44, `Giroconto: «${name}» è alto ${height} punti.`);
  }
  await page.unroute('**/api/transactions?*');
};

/** Senza movimenti la pagina dice cosa fare e lo fa fare. */
const emptyMovements: Flow = async (page, origin) => {
  await page.route('**/api/transactions?*', (route) =>
    route.fulfill({ json: [] }),
  );
  await page.route('**/api/bootstrap', async (route) => {
    const response = await route.fetch();
    await route.fulfill({
      response,
      json: { ...((await response.json()) as object), years: [] },
    });
  });
  for (const [button, dialog] of [
    ['Aggiungi un movimento', 'Nuovo movimento'],
    ['Importa un estratto conto', 'Importa movimenti'],
  ] as const) {
    await page.goto(`${origin}/movimenti`);
    await page.getByRole('button', { name: button }).click();
    await page.getByRole('dialog', { name: dialog }).waitFor();
  }
  await page.unroute('**/api/transactions?*');
  await page.unroute('**/api/bootstrap');
};

const MOVEMENT_FLOWS = [findOldMovement, askTransferOnce, emptyMovements];

// --- Movimenti: fine -----------------------------------------------------

// ---- Conti e banche (g4-conti) ----

/** Senza conti la pagina offre i due modi per cominciare. */
const emptyAccounts: Flow = async (page, origin) => {
  await page.goto(`${origin}/conti`);
  await page.getByRole('button', { name: 'Collega la tua banca' }).waitFor();
  await page.getByRole('button', { name: 'Crea un conto' }).click();
  await page.getByRole('dialog', { name: 'Nuovo conto' }).waitFor();
  await page.goto(origin);
};

/** La procedura della banca si apre dal menu e dalla riga in cima a Conti. */
const connectBank: Flow = async (page, origin) => {
  await page.goto(`${origin}/conti`);
  // Il server di prova non ha il segreto: si parte dalla preparazione.
  const wizard = page.getByRole('dialog', { name: 'Prepara Cash' });
  const opened = async (from: string) => {
    await wizard
      .getByText('Lo fa una volta sola chi ha installato Cash.')
      .waitFor({ timeout: 15_000 })
      .catch(() => {
        throw new Error(`Collega una banca: non si apre ${from}.`);
      });
    await page.keyboard.press('Escape');
    await wizard.waitFor({ state: 'hidden' });
  };
  await page.getByRole('button', { name: 'Altre azioni' }).click();
  await page.getByRole('button', { name: 'Collega una banca' }).click();
  await opened('dal menu');
  await page
    .getByRole('button', { name: 'Nessuna banca collegata' })
    .filter({ visible: true })
    .click();
  await opened('dalla riga in cima');
};

/** Il saldo parte solo se la persona lo cambia, anche scritto «4.333,31». */
const editAccount: Flow = async (page, origin) => {
  const name = 'Conto da modificare';
  const fields = {
    name,
    kind: 'bank',
    bank: null,
    ownerId: null,
    archived: false,
  };
  const { id } = await send<{ id: string }>(page, 'POST', 'accounts', {
    ...fields,
    openingBalance: 4_333_31,
  });
  await page.goto(`${origin}/conti`);
  const dialog = page.getByRole('dialog', { name: 'Modifica conto' });
  const balance = dialog.getByLabel('Saldo attuale (€)');
  const save = async (): Promise<{ balance?: number }> => {
    const request = page.waitForRequest((item) => item.method() === 'PUT');
    await dialog.getByRole('button', { name: 'Salva' }).click();
    const body = (await request).postDataJSON() as { balance?: number };
    await dialog.waitFor({ state: 'hidden', timeout: 15_000 });
    return body;
  };
  const current = async () =>
    (await accounts(page)).find((item) => item.id === id)!.balance;

  await page.getByRole('button', { name: `Modifica ${name}` }).click();
  const shown = await balance.inputValue();
  check(shown === '4.333,31', `Modifica conto: il saldo appare «${shown}».`);
  check(
    !('balance' in (await save())),
    'Modifica conto: il saldo parte anche se nessuno lo tocca.',
  );
  check(
    (await current()) === 4_333_31,
    'Modifica conto: il saldo è cambiato senza toccarlo.',
  );

  await page.getByRole('button', { name: `Modifica ${name}` }).click();
  await balance.fill('5.000,10');
  await dialog.getByText('Archiviato: non si propone').click();
  await save();
  check(
    (await current()) === 5_000_10,
    'Modifica conto: il saldo nuovo non è stato salvato.',
  );

  // Archiviato, sta nel gruppo chiuso in fondo.
  const edit = page.getByRole('button', { name: `Modifica ${name}` });
  await edit.waitFor({ state: 'hidden' });
  await page.getByRole('button', { name: /^Archiviati \(1\)/ }).click();
  await edit.waitFor();
  await send(page, 'DELETE', `accounts/${id}`);
};

const ACCOUNT_FLOWS = [connectBank, editAccount];

// ---- fine Conti e banche ----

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

    await emptyAccounts(page, origin, errors);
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
    for (const flow of [
      lostAnswer,
      renameKeepsBalance,
      importTwice,
      hiddenAmounts,
      ...MOVEMENT_FLOWS,
      ...ACCOUNT_FLOWS,
    ]) {
      await flow(page, origin, errors);
      check(!errors.length, `Errori nel browser:\n${errors.join('\n')}`);
    }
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
    'Cash si avvia, è chiuso agli estranei, tutte le sezioni si aprono e i flussi critici tengono.',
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
