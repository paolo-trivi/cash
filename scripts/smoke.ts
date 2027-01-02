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
    if (path !== '/analisi') return;
    // Il dettaglio che compare passando sopra le colonne.
    await page
      .getByRole('figure', { name: /^Entrate e uscite per mese/ })
      .first()
      .hover();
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
  await dialog.getByText('Archiviato', { exact: true }).click();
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

/* ---- G7 · Avvio, testo grande e Altro: inizio ---- */

/** Con la rete lenta l'apertura dice che sta caricando, ma non subito. */
const slowStart: Flow = async (page, origin) => {
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route('**/api/**', async (route) => {
    await held;
    await route.continue();
  });
  await page.goto(origin);
  const loading = page.getByRole('status').getByText('Carico i dati…');
  check(!(await loading.count()), 'Avvio lento: avvisa prima di 3 secondi.');
  await loading.waitFor({ timeout: 6_000 });
  await page
    .getByText('Ci sta mettendo più del solito.')
    .waitFor({ timeout: 10_000 });
  release();
  await page.getByText('Saldo di oggi').first().waitFor({ timeout: 15_000 });
  check(!(await loading.count()), 'Avvio lento: l’avviso resta a schermo.');
  await page.unroute('**/api/**');
};

/** Un errore all'apertura si spiega a parole, e «Riprova» carica i dati. */
const failedStart: Flow = async (page, origin, errors) => {
  await page.route('**/api/bootstrap', (route) =>
    route.fulfill({
      status: 500,
      contentType: 'application/json',
      body: '{"error":"boom"}',
    }),
  );
  await page.goto(origin);
  await page
    .getByRole('heading', { name: 'Cash non riesce a caricare i dati' })
    .waitFor({ timeout: 15_000 });
  await page.getByText('Errore 500: boom').waitFor();
  await page.unroute('**/api/bootstrap');
  await page.getByRole('button', { name: 'Riprova' }).click();
  await page.getByText('Saldo di oggi').first().waitFor({ timeout: 15_000 });
  // Gli errori voluti: la risposta 500 e la sua riga in console.
  const wanted = errors.filter((text) => /\b500\b/.test(text));
  check(wanted.length, 'Errore all’avvio: manca il 500 atteso.');
  for (const text of wanted) errors.splice(errors.indexOf(text), 1);
};

/** Con il testo ingrandito barra in basso e titoli restano leggibili. */
const bigText: Flow = async (page, origin) => {
  const size = page.viewportSize()!;
  for (const width of [375, 390])
    for (const percent of [130, 160, 200]) {
      await page.setViewportSize({ width, height: size.height });
      for (const path of ['/', '/movimenti', '/categorie', '/notifiche']) {
        await page.goto(origin + path);
        await page.getByRole('link', { name: 'Panoramica' }).last().waitFor();
        await page.addStyleTag({
          content: `html { font-size: ${percent}% !important }`,
        });
        // Come testo: questo file si compila senza i tipi del browser.
        const broken = await page.evaluate<string>(`(() => {
          const range = document.createRange();
          const text = (item) => {
            range.selectNodeContents(item);
            return range.getBoundingClientRect();
          };
          const out = [];
          for (const link of document.querySelectorAll('nav[aria-label="Sezioni"] a')) {
            const column = link.getBoundingClientRect();
            const label = text(link.lastElementChild ?? link);
            const own = text(link);
            if (Math.min(label.left, own.left) < column.left - 0.5 ||
                Math.max(label.right, own.right) > column.right + 0.5)
              out.push(link.textContent);
          }
          const title = document.querySelector('header h1');
          if (title.scrollWidth > title.clientWidth) out.push('titolo');
          return out.join(', ');
        })()`);
        check(
          !broken,
          `Testo al ${percent}% a ${width} px, ${path}: non ci sta ${broken}.`,
        );
      }
    }
  await page.setViewportSize(size);
};

/**
 * Le zone che il dito prende davvero, con meno di 44 px di lato: dal centro di
 * ogni comando si cammina finché risponde ancora lui. Così contano anche la
 * riga di un interruttore e i bordi invisibili attorno a una casella.
 * In più i campi con il testo sotto i 16 px: iPhone ingrandirebbe la pagina.
 */
const smallAreas = async (page: Page) => {
  // Dopo l'apertura: il logo, e il suo scivolare al suo posto, coprono tutto.
  for (let i = 0; i < 50; i++) {
    const open = await page.evaluate<boolean>(`(() => {
      const top = document.elementFromPoint(innerWidth / 2, innerHeight / 2);
      return !!top && top !== document.documentElement && !top.closest('.cash-intro');
    })()`);
    if (open) break;
    await sleep(100);
  }
  // Pannelli e avvisi si misurano da fermi.
  await sleep(400);
  // Come testo: questo file si compila senza i tipi del browser.
  return page.evaluate<string>(`(() => {
    const root =
      [...document.querySelectorAll('[role="dialog"], [role="alertdialog"]')].at(-1) ??
      document.body;
    const name = (item) =>
      item.ariaLabel || item.labels?.[0]?.textContent || item.textContent.trim() || item.tagName;
    const found = [];
    for (const item of root.querySelectorAll(
      'a[href], button, select, input, textarea, summary, label:has(input), [role="switch"], [role="checkbox"]',
    )) {
      const style = getComputedStyle(item);
      let box = item.getBoundingClientRect();
      if (box.width < 2 || box.height < 2 || style.visibility === 'hidden' ||
          style.opacity === '0' || item.closest('[aria-hidden="true"], [inert]')) continue;
      if (item.matches('input:not([type="checkbox"], [type="radio"]), select, textarea') &&
          parseFloat(style.fontSize) < 16)
        found.push('testo piccolo in ' + name(item));
      if (box.width >= 43.5 && box.height >= 43.5) continue;
      item.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
      box = item.getBoundingClientRect();
      const mine = (hit) => hit && (item.contains(hit) ||
        [...(item.labels ?? [])].some((label) => label.contains(hit)));
      const walk = (x, y) => {
        let steps = 0;
        while (steps < 60 && mine(document.elementFromPoint(
          box.x + box.width / 2 + x * (steps + 1),
          box.y + box.height / 2 + y * (steps + 1),
        ))) steps++;
        return steps;
      };
      const width = walk(-1, 0) + walk(1, 0) + 1;
      const height = walk(0, -1) + walk(0, 1) + 1;
      if (width < 43.5 || height < 43.5)
        found.push(name(item) + ' (' + width + ' × ' + height + ')');
    }
    return [...new Set(found)].join(', ');
  })()`);
};

/** In ogni sezione e nei pannelli principali si tocca bene, con il dito. */
const touchAreas: Flow = async (page, origin) => {
  // Con le notifiche bloccate le scelte dei promemoria non compaiono.
  await page.context().grantPermissions(['notifications'], { origin });
  for (const [path, text] of [
    ['/', 'Saldo di oggi'],
    ['/movimenti', 'Movimenti'],
    ['/analisi', 'Entrate e uscite'],
    ['/budget', 'Nessun budget'],
    ['/scadenze', 'Scadenze'],
    ['/rimborsi', 'Quanto deve ancora tornare?'],
    ['/conti', 'Banche collegate'],
    ['/patrimonio', 'Patrimonio nel tempo'],
    ['/categorie', 'Regole automatiche'],
    ['/famiglia', 'Famiglia'],
    ['/notifiche', 'Quanto prima'],
    ['/altro', 'Il tuo profilo'],
  ]) {
    await page.goto(origin + path);
    await page
      .getByText(text!, { exact: true })
      .filter({ visible: true })
      .first()
      .waitFor();
    const small = await smallAreas(page);
    check(!small, `${path}: meno di 44 px per ${small}.`);
  }
  for (const [path, title, ...steps] of [
    ['/', 'Nuovo movimento', 'Nuovo movimento'],
    ['/', 'Importa movimenti', 'Altre azioni', 'Importa un estratto conto'],
    ['/scadenze', 'Nuova scadenza', 'Nuova scadenza'],
    ['/conti', 'Nuovo conto', 'Altre azioni', 'Nuovo conto'],
    ['/conti', 'Prepara Cash', 'Altre azioni', 'Collega una banca'],
    ['/categorie', 'Nuova categoria', 'Nuova categoria'],
    ['/categorie', 'Nuova regola', 'Nuova regola'],
    ['/budget', 'Nuovo budget', 'Nuovo budget'],
  ]) {
    await page.goto(origin + path);
    for (const step of steps)
      await page
        .getByRole('button', { name: step, exact: true })
        .filter({ visible: true })
        .first()
        .click();
    const panel = page.getByRole('dialog', { name: title! });
    await panel.waitFor();
    // Aperte le spunte, compaiono altri campi.
    const unusual = panel.getByRole('checkbox', {
      name: 'Spesa fuori dal solito',
    });
    if (await unusual.count()) await unusual.click();
    const small = await smallAreas(page);
    check(!small, `«${title}»: meno di 44 px per ${small}.`);
  }
  // Toccare la scritta accende e spegne, una volta sola.
  await page.goto(`${origin}/notifiche`);
  const toggle = page.getByRole('switch', { name: 'Rincari' });
  const before = await toggle.isChecked();
  await page.getByText('Rincari', { exact: true }).click();
  check(
    (await toggle.isChecked()) !== before,
    'Promemoria: toccando la riga l’interruttore non cambia.',
  );
  await toggle.click();
  check(
    (await toggle.isChecked()) === before,
    'Promemoria: toccando l’interruttore non cambia, o cambia due volte.',
  );
  await page.context().clearPermissions();
};

/** Altro porta al profilo, Budget dice il giorno, Rimborsi cosa si carica. */
const otherPages: Flow = async (page, origin) => {
  await page.goto(`${origin}/altro`);
  const profile = page.getByRole('link', { name: 'Il tuo profilo' });
  await profile.click();
  await page.getByRole('dialog', { name: 'Il tuo profilo' }).waitFor();

  await page.goto(`${origin}/budget`);
  await page
    .getByRole('main')
    .getByText('Nuovo budget', { exact: true })
    .click();
  await page.getByRole('dialog', { name: 'Nuovo budget' }).waitFor();
  const { categories, me } = await send<{
    categories: { id: string }[];
    me: { id: string };
  }>(page, 'GET', 'bootstrap');
  const month = await page.evaluate<string>(
    `[new Date().getFullYear(), String(new Date().getMonth() + 1).padStart(2, '0')].join('-')`,
  );
  await send(page, 'PUT', 'budgets', {
    categoryId: categories[0]!.id,
    month,
    amount: 100_00,
  });
  await page.goto(`${origin}/budget`);
  const day = page.getByText(/^Oggi è il giorno \d+ di \d+$/);
  await day.waitFor();
  check(
    (await page.locator('[data-slot="budget-today"]').count()) === 2,
    'Budget: la tacca di oggi non è su ogni barra.',
  );
  await page.getByRole('button', { name: 'Mese precedente' }).click();
  await day.waitFor({ state: 'hidden' });

  await send(page, 'PUT', 'tax-returns', {
    memberId: me.id,
    year: new Date().getFullYear() - 1,
    refund: null,
    rates: [
      {
        description: 'Infissi',
        year: new Date().getFullYear() - 1,
        spent: 1_000_00,
        percent: 50,
        installment: 1,
        installments: 10,
      },
    ],
  });
  await page.goto(`${origin}/rimborsi`);
  await page.getByText('Anno per anno').waitFor();
  const choosing = page.waitForEvent('filechooser');
  await page.getByText('Carica il 730', { exact: true }).click();
  await choosing;
};

/* ---- G7 · Avvio, testo grande e Altro: fine ---- */
// --- G3 Scadenze -----------------------------------------------------------
/** In Scadenze si vede subito cosa è in ritardo, prima delle proposte di Cash. */
const lateFirst: Flow = async (page, origin) => {
  const [account] = await accounts(page);
  check(account, 'Scadenze: manca il conto di prova.');
  const day = (offset: number) =>
    new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);

  // Senza scadenze il pulsante apre lo stesso modulo dell'icona in alto.
  await page.goto(`${origin}/scadenze`);
  await page.getByRole('button', { name: 'Aggiungi una scadenza' }).click();
  await page.getByRole('dialog', { name: 'Nuova scadenza' }).waitFor();

  for (const name of ['Musica Demo', 'Fibra Demo'])
    for (const offset of [-95, -65, -35, -5])
      await send(page, 'POST', 'transactions', {
        ...movement(account.id, day(offset), {
          description: name,
          amount: -9_99,
        }),
      });
  for (const [description, offset] of [
    ['Tassa in ritardo', -3],
    ['Tassa lontana', 120],
  ] as const)
    await send(page, 'POST', 'recurring', {
      id: crypto.randomUUID(),
      description,
      amount: -50_00,
      accountId: account.id,
      categoryId: null,
      paidBy: null,
      frequency: 'yearly',
      nextDate: day(offset),
      active: true,
      notes: '',
      matchText: null,
      variable: false,
      lastDate: null,
      remindDays: null,
    });

  await page.goto(`${origin}/scadenze`);
  const found = page.getByRole('button', { name: /^Trovati 2 pagamenti/ });
  await found.waitFor();
  // Sopra la barra in basso, senza scorrere.
  const bar = await page
    .getByRole('button', { name: 'Nuovo movimento' })
    .filter({ visible: true })
    .last()
    .boundingBox();
  const late = page.getByRole('button', { name: 'Registra Tassa in ritardo' });
  for (const target of [
    page.getByRole('heading', { name: 'In ritardo' }),
    page.getByRole('button', { name: 'Modifica Tassa in ritardo' }),
    late,
  ]) {
    const box = await target.boundingBox();
    check(
      bar && box && box.y >= 0 && box.y + box.height <= bar.y,
      `Scadenze: quella in ritardo non sta nel primo schermo (${box?.y} px).`,
    );
  }
  check(
    (await page.getByText(/^Da pagare\s*50,00/).count()) === 2,
    'Scadenze: i gruppi non dicono quanto c’è da pagare.',
  );
  // Lontana: si registra ancora, ma il pulsante non è in evidenza.
  const early = { name: 'Registra in anticipo Tassa lontana' };
  check(
    (await page.getByRole('button', early).count()) === 1 &&
      !(await page
        .getByRole('button', { name: 'Registra Tassa lontana' })
        .count()),
    'Scadenze: «Registra» è in evidenza anche su una scadenza lontana.',
  );

  // Le proposte si aprono toccando la riga, con le stesse azioni.
  const add = page.getByRole('button', { name: 'Aggiungi Musica Demo' });
  check(!(await add.isVisible()), 'Scadenze: le proposte sono già aperte.');
  await found.click();
  await add.click();
  await page
    .getByRole('button', { name: 'Modifica Musica Demo' })
    .waitFor({ timeout: 15_000 });
};
// --- fine G3 Scadenze ------------------------------------------------------

// ─── G5 · Pannelli e annulla ────────────────────────────────────────────────

/** Apre un movimento nuovo dalla Panoramica e restituisce la finestra. */
async function newMovement(page: Page, origin: string) {
  await page.goto(origin);
  await page
    .getByRole('button', { name: 'Nuovo movimento' })
    .filter({ visible: true })
    .first()
    .click();
  const dialog = page.getByRole('dialog', { name: 'Nuovo movimento' });
  await dialog.waitFor();
  return dialog;
}

/** Chiudere un modulo non butta via ciò che si è scritto senza chiederlo. */
const keepsWriting: Flow = async (page, origin) => {
  const dialog = await newMovement(page, origin);
  const question = page.getByRole('alertdialog', {
    name: 'Uscire senza salvare?',
  });
  const outside = () => page.mouse.click(195, 8);
  // Senza modifiche si chiude subito.
  await outside();
  await dialog.waitFor({ state: 'hidden' });
  await newMovement(page, origin);
  await dialog.getByLabel('Importo (€)').fill('8,88');
  await dialog.getByLabel('Descrizione').fill('Da non perdere');
  // La maniglia in alto: giù con il dito, oltre la soglia.
  const drag = async () => {
    const { x, y, width } = (await dialog.boundingBox())!;
    await page.mouse.move(x + width / 2, y + 20);
    await page.mouse.down();
    await page.mouse.move(x + width / 2, y + 320, { steps: 8 });
    await page.mouse.up();
  };
  for (const [way, leave] of [
    ['toccando fuori', outside],
    ['con Esc', () => page.keyboard.press('Escape')],
    ['con la X', () => dialog.getByRole('button', { name: 'Chiudi' }).click()],
    ['trascinando', drag],
  ] as const) {
    await leave();
    await question.waitFor({ timeout: 5_000 }).catch(() => {
      throw new Error(`Uscire senza salvare: ${way} non lo chiede.`);
    });
    await question.getByRole('button', { name: 'Continua a scrivere' }).click();
    await question.waitFor({ state: 'hidden' });
    check(
      (await dialog.getByLabel('Importo (€)').inputValue()) === '8,88' &&
        (await dialog.getByLabel('Descrizione').inputValue()) ===
          'Da non perdere',
      `Uscire senza salvare: ${way} i dati scritti si perdono.`,
    );
  }
  await outside();
  await question.getByRole('button', { name: 'Esci' }).click();
  await dialog.waitFor({ state: 'hidden' });
  check(
    !(await described(page, 'Da non perdere')),
    'Uscire senza salvare: il movimento è stato salvato lo stesso.',
  );
};

/** Un campo vuoto lo spiega Cash, sotto il campo e a chi usa VoiceOver. */
const explainsMissing: Flow = async (page, origin) => {
  const dialog = await newMovement(page, origin);
  await dialog.getByLabel('Importo (€)').fill('3,00');
  await dialog.getByRole('button', { name: 'Salva' }).click();
  await dialog
    .getByText('Scrivi una descrizione, per esempio Spesa.')
    .waitFor({ timeout: 5_000 });
  const field = dialog.getByLabel('Descrizione');
  // Come testo: questo file si compila senza i tipi del browser.
  const told = await page.evaluate<string>(`(() => {
    const item = document.activeElement;
    return item.getAttribute('aria-invalid') + ' ' +
      document.getElementById(item.getAttribute('aria-describedby'))?.textContent;
  })()`);
  check(
    told === 'true Scrivi una descrizione, per esempio Spesa.',
    `Campo mancante: il campo attivo dice «${told}».`,
  );
  await field.fill('Corretto');
  await dialog
    .getByText('Scrivi una descrizione, per esempio Spesa.')
    .waitFor({ state: 'hidden' });
};

/** «Annulla» nell'avviso toglie il movimento appena aggiunto, e solo quello. */
const undoesNew: Flow = async (page, origin) => {
  const before = (await accounts(page)).reduce(
    (sum, item) => sum + item.balance,
    0,
  );
  const dialog = await newMovement(page, origin);
  await dialog.getByLabel('Importo (€)').fill('9,99');
  await dialog.getByLabel('Descrizione').fill('Da annullare');
  await dialog.getByRole('button', { name: 'Salva' }).click();
  await page
    .getByText('Movimento aggiunto')
    .first()
    .waitFor({ timeout: 15_000 });
  check(
    (await described(page, 'Da annullare')) === 1,
    'Annulla: il movimento non è stato aggiunto.',
  );
  await page.getByRole('button', { name: 'Annulla', exact: true }).click();
  await page
    .getByText('Movimento eliminato')
    .first()
    .waitFor({ timeout: 15_000 });
  check(
    !(await described(page, 'Da annullare')),
    'Annulla: il movimento c’è ancora.',
  );
  const after = (await accounts(page)).reduce(
    (sum, item) => sum + item.balance,
    0,
  );
  check(after === before, `Annulla: il saldo è ${after} invece di ${before}.`);
};

const panels = [keepsWriting, explainsMissing, undoesNew];

// ─── fine G5 ────────────────────────────────────────────────────────────────

// --- Gruppo G6: Analisi e Patrimonio -------------------------------------

/** Il mese «YYYY-MM» di tanti mesi fa. */
const monthsAgo = (count: number) => {
  const today = new Date();
  return new Date(
    Date.UTC(today.getUTCFullYear(), today.getUTCMonth() - count, 1),
  )
    .toISOString()
    .slice(0, 7);
};
const shortMonth = (month: string) =>
  new Intl.DateTimeFormat('it-IT', { month: 'short', timeZone: 'UTC' }).format(
    new Date(`${month}-01T00:00:00Z`),
  );

/**
 * Analisi si apre sugli ultimi 12 mesi e la tabella mostra il mese scorso: il
 * 2 gennaio 2027, dicembre 2026. Scorre anche da tastiera.
 */
const analysisStart: Flow = async (page, origin) => {
  const [account] = await accounts(page);
  check(account, 'Analisi: manca il conto di prova.');
  const last = monthsAgo(1);
  await send(page, 'POST', 'transactions', {
    ...movement(account.id, `${last}-15`, {
      description: 'Spesa del mese scorso',
      amount: -43_21,
    }),
  });
  await page.goto(`${origin}/analisi`);
  await page
    .getByRole('button', { name: 'Periodo: Ultimi 12 mesi' })
    .waitFor({ timeout: 15_000 })
    .catch(() => {
      throw new Error('Analisi: non si apre su «Ultimi 12 mesi».');
    });
  const table = page.getByRole('region', {
    name: /^Uscite per categoria e mese/,
  });
  const heads = (await table.getByRole('columnheader').allInnerTexts()).map(
    (text) => text.replace(/\s+/g, ' ').trim(),
  );
  const title = (month: string) => `${shortMonth(month)} ${month.slice(0, 4)}`;
  check(
    heads.length === 14 && heads[1] === title(monthsAgo(0)),
    `Analisi: la tabella non parte dal mese in corso: ${heads.join(', ')}.`,
  );
  check(
    heads[2] === title(last),
    `Analisi: la seconda colonna è «${heads[2]}» invece di «${title(last)}».`,
  );
  // Il mese scorso si vede senza scorrere, con il suo importo.
  const frame = (await table.boundingBox())!;
  const column = (await table.getByRole('columnheader').nth(2).boundingBox())!;
  check(
    column.x + column.width <= frame.x + frame.width,
    'Analisi: per vedere il mese scorso bisogna scorrere.',
  );
  check(
    /\d\s€/.test(
      await table
        .getByRole('row', { name: /^Uscite/ })
        .getByRole('cell')
        .nth(1)
        .innerText(),
    ),
    'Analisi: nel mese scorso non c’è nessun importo.',
  );
  check(
    !/(^|\s)0,00\s€/.test(await table.innerText()),
    'Analisi: una cella vuota dice «0,00 €» invece di «–».',
  );
  const scrolled = async () =>
    Number(await table.evaluate((item) => Reflect.get(item, 'scrollLeft')));
  await table.focus();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await sleep(500);
  check((await scrolled()) > 0, 'Analisi: la tabella non scorre da tastiera.');
};

/** Ogni grafico ha un nome e si legge a parole; il Tab non entra nel disegno. */
const spokenCharts: Flow = async (page, origin) => {
  for (const path of ['/analisi', '/patrimonio']) {
    await page.goto(origin + path);
    const figures = page.getByRole('figure');
    await figures.first().waitFor({ timeout: 15_000 });
    await page.locator('.recharts-surface').first().waitFor();
    check(
      !(await page
        .locator('svg[role="application"], svg[tabindex="0"]')
        .count()),
      `${path}: il disegno di un grafico si prende il Tab.`,
    );
    for (const figure of await figures.all()) {
      const name = await figure.getAttribute('aria-label');
      check(name, `${path}: un grafico non ha un nome.`);
      check(
        /(Minimo|Sempre) .*\d\s€/.test((await figure.textContent()) ?? ''),
        `${path}: «${name}» non si legge a parole.`,
      );
    }
  }
};

// --- Fine gruppo G6 ------------------------------------------------------

// --- Panoramica (gruppo G2) ---

// Gruppo N3: rifiniture.

/** Con VoiceOver si salta da un riquadro all'altro: i titoli sono intestazioni. */
const realHeadings: Flow = async (page, origin) => {
  for (const [path, title, blocks] of [
    ['/', 'Panoramica', ['Prossime scadenze', 'Dove vanno i soldi']],
    ['/analisi', 'Analisi', ['Entrate e uscite', 'Chi ha pagato']],
  ] as const) {
    await page.goto(origin + path);
    for (const name of blocks)
      await page
        .getByRole('heading', { level: 2, name, exact: true })
        .waitFor()
        .catch(() => {
          throw new Error(`${path}: «${name}» non è un'intestazione.`);
        });
    const pages = await page.getByRole('heading', { level: 1 }).allInnerTexts();
    check(
      pages.join() === title,
      `${path}: un solo titolo di pagina, non «${pages.join(', ')}».`,
    );
  }
};

/** Le spunte hanno un nome corto e una spiegazione, che si legge e si tocca. */
const plainWords: Flow = async (page, origin) => {
  await page.goto(`${origin}/scadenze`);
  // Sul telefono «+» aggiunge: la scritta c'è solo per chi ascolta.
  await page.getByRole('button', { name: 'Nuova scadenza' }).first().click();
  const end = page.getByLabel('Finisce il (facoltativo)', { exact: true });
  await end.waitFor();
  await page.getByText('Lascia vuoto se non ha una fine.').waitFor();
  check(
    (await end.getAttribute('type')) === 'date',
    'Scadenza: «Finisce il» non è una data.',
  );

  await page.goto(origin);
  await page.getByRole('button', { name: 'Nuovo movimento' }).first().click();
  const skip = page.getByRole('checkbox', {
    name: 'Non contare nei totali',
    exact: true,
  });
  await page.getByText('Resta nel saldo e nell’elenco').click();
  check(
    await skip.isChecked(),
    'Nuovo movimento: toccando la spiegazione la spunta non cambia.',
  );
  const description = await skip.getAttribute('aria-describedby');
  check(
    description &&
      (await page.locator(`[id="${description}"]`).innerText()).includes(
        'non conta in nessun totale',
      ),
    'Nuovo movimento: la spiegazione non è collegata alla spunta.',
  );
};

/** Con il testo al doppio il mese non spinge fuori la freccia dopo. */
const bigMonth: Flow = async (page, origin) => {
  await page.goto(`${origin}/budget`);
  const next = page.getByRole('button', { name: 'Mese successivo' });
  await next.waitFor();
  await page.addStyleTag({
    content: 'html { font-size: 200% !important }',
  });
  const box = await next.boundingBox();
  const width = page.viewportSize()!.width;
  check(
    box && box.x + box.width <= width,
    'Budget, testo al doppio: la freccia del mese dopo è fuori dallo schermo.',
  );
};

const FINISHING_FLOWS = [realHeadings, plainWords, bigMonth];

// Fine del gruppo N3.

/** Senza conti la Panoramica accoglie e propone le due strade per partire. */
const welcome: Flow = async (page, origin) => {
  for (const name of ['Crea un conto', 'Collega la banca']) {
    await page.goto(origin);
    await page.getByRole('button', { name }).click();
    await page.waitForURL(`${origin}/conti`, { timeout: 15_000 });
  }
};

/** Saldo, entrate e uscite si leggono senza scorrere, anche su un telefono piccolo. */
const firstScreen: Flow = async (page, origin) => {
  const size = page.viewportSize()!;
  for (const viewport of [size, { width: 375, height: 667 }]) {
    await page.setViewportSize(viewport);
    await page.goto(origin);
    const summary = page.getByRole('group', { name: 'Riepilogo' });
    await summary.waitFor();
    const bar = (await page
      .getByRole('navigation', { name: 'Sezioni' })
      .boundingBox())!;
    for (const title of ['Saldo di oggi', 'Entrate', 'Uscite']) {
      const amount = summary
        .getByText(title, { exact: true })
        .locator('xpath=ancestor::div[2]/p');
      const text = (await amount.textContent()) ?? '';
      check(/€/.test(text), `Panoramica: «${title}» non ha un importo.`);
      const box = (await amount.boundingBox())!;
      check(
        box.y > 0 && box.y + box.height <= bar.y,
        `Panoramica: a ${viewport.width}×${viewport.height} «${title}» è a ${Math.round(box.y)} px, fuori dal primo schermo.`,
      );
    }
  }
  await page.setViewportSize(size);
};

/** «Da fare» raccoglie le domande in un pannello; senza nulla da fare non c'è. */
const toDoPanel: Flow = async (page, origin) => {
  const row = page.getByRole('button', { name: /cos[ae] da controllare/ });
  const summary = page.getByRole('group', { name: 'Riepilogo' });
  await page.goto(origin);
  await summary.waitFor();
  check(
    !(await row.count()),
    'Da fare: la riga c’è anche senza nulla da fare.',
  );
  const [account] = await accounts(page);
  check(account, 'Da fare: manca il conto di prova.');
  await send(page, 'POST', 'transactions', {
    ...movement(account.id, new Date().toISOString().slice(0, 10), {
      description: 'Spesa insolita',
      amount: -900_00,
    }),
  });
  await page.goto(origin);
  await row.click();
  const panel = page.getByRole('dialog', { name: 'Da fare' });
  await panel.getByText('Questa spesa tornerà?').waitFor();
  check(
    /\d{1,2} \p{L}{3} \d{4}/u.test(
      (await panel
        .getByRole('button', { name: /Spesa insolita/ })
        .textContent()) ?? '',
    ),
    'Da fare: la domanda non mostra la data intera.',
  );
  for (const answer of ['Capita di rado', 'Si ripete', 'È normale'])
    await panel.getByRole('button', { name: answer }).waitFor();
  await panel.getByRole('button', { name: 'È normale' }).click();
  await panel.getByText('Tutto fatto, grazie.').waitFor({ timeout: 15_000 });
  await panel.getByRole('button', { name: 'Chiudi' }).click();
  await row.waitFor({ state: 'hidden' });
};

// --- fine Panoramica (gruppo G2) ---

// --- Vista per persona e benvenuto (gruppo N2) ---

/** Il benvenuto compare a chi entra la prima volta, e poi mai più. */
const firstVisit: Flow = async (page, origin) => {
  await page.goto(origin);
  const panel = page.getByRole('dialog', { name: /benvenuto in Cash$/ });
  await panel.waitFor({ timeout: 15_000 }).catch(() => {
    throw new Error('Benvenuto: al primo accesso non compare.');
  });
  await panel.getByRole('button', { name: 'Ho capito' }).click();
  await panel.waitFor({ state: 'hidden' });
  await page.goto(origin);
  await page.getByRole('group', { name: 'Riepilogo' }).waitFor();
  // Il tempo dell'apertura col logo, dopo cui comparirebbe.
  await page.locator('.cash-intro').waitFor({ state: 'detached' });
  await sleep(500);
  check(!(await panel.count()), 'Benvenuto: compare una seconda volta.');
};

/** La persona scelta in Panoramica vale ovunque, finché non si torna a Famiglia. */
const oneView: Flow = async (page, origin) => {
  const { me } = await send<{ me: { id: string; name: string } }>(
    page,
    'GET',
    'bootstrap',
  );
  await send(page, 'POST', 'accounts', {
    name: 'Conto personale',
    kind: 'bank',
    bank: null,
    ownerId: me.id,
    openingBalance: 0,
    archived: false,
  });
  const own = (await accounts(page)).find(
    (item) => item.name === 'Conto personale',
  );
  check(own, 'Vista: manca il conto personale.');
  await send(page, 'POST', 'transactions', {
    ...movement(own.id, new Date().toISOString().slice(0, 10), {
      description: 'Solo mia',
      amount: -11_11,
    }),
  });
  await page.goto(origin);
  const picker = page.getByLabel('Conti di', { exact: true });
  await picker.selectOption(`di:${me.id}`);
  const tab = (name: string) =>
    page
      .getByRole('navigation', { name: 'Sezioni' })
      .getByRole('link', { name })
      .click();
  const chip = page.getByRole('button', {
    name: `Togli il filtro Conti di ${me.name}`,
  });
  const spent = async () =>
    (
      await page
        .getByRole('main')
        .locator('dl > div', { hasText: 'Uscite' })
        .locator('dd')
        .first()
        .innerText()
    ).replace(/\s/g, ' ');
  await tab('Movimenti');
  await chip.waitFor({ timeout: 15_000 }).catch(() => {
    throw new Error('Vista: Movimenti non dice di chi sono i conti.');
  });
  const mine = await spent();
  check(mine === '11,11 €', `Vista: le uscite sono ${mine} invece di 11,11 €.`);
  // Ricaricando resta scelta, e vale anche in Scadenze.
  await page.reload();
  await chip.waitFor({ timeout: 15_000 }).catch(() => {
    throw new Error('Vista: ricaricando la pagina si perde.');
  });
  await tab('Scadenze');
  const back = page.getByRole('button', {
    name: `Conti di ${me.name} Torna a Famiglia`,
  });
  const box = await back.boundingBox();
  check(
    box && box.height >= 43.5,
    `Vista: il ritorno a Famiglia è alto ${box?.height} punti.`,
  );
  await tab('Movimenti');
  await chip.click();
  await chip.waitFor({ state: 'detached' });
  // I totali si aggiornano un attimo dopo l'etichetta: si aspetta che cambino.
  let all = await spent();
  for (let i = 0; i < 50 && all === mine; i++) {
    await page.waitForTimeout(100);
    all = await spent();
  }
  check(all !== mine, 'Vista: tornando a Famiglia i totali non cambiano.');
  await tab('Panoramica');
  check(
    (await picker.inputValue()) === '',
    'Vista: la Panoramica non è tornata a Famiglia.',
  );
  check(!(await back.count()), 'Vista: l’etichetta resta anche su Famiglia.');
};

/** Il profilo ha un indirizzo suo, e chiuso non si riapre da solo. */
const ownProfile: Flow = async (page, origin) => {
  await page.goto(`${origin}/famiglia?profilo`);
  const dialog = page.getByRole('dialog', { name: 'Il tuo profilo' });
  await dialog.getByLabel('Nome', { exact: true }).waitFor({ timeout: 15_000 });
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'hidden' });
  await page.reload();
  await page.getByRole('button', { name: 'Esci da Cash' }).waitFor();
  check(!(await dialog.count()), 'Profilo: si riapre ricaricando la pagina.');
};

const VIEW_FLOWS = [oneView, ownProfile];

// --- fine Vista per persona e benvenuto (gruppo N2) ---

// --- N1 · Numeri nuovi: inizio ---------------------------------------------

/**
 * È il 2 gennaio 2021: il confronto parla dei primi giorni di dicembre, «Ti
 * restano» c'è nel mese in corso e non in uno passato, e toccando il confronto
 * si legge cosa è cambiato.
 */
const newNumbers: Flow = async (page, origin, errors) => {
  await page.goto(origin);
  const [account] = await accounts(page);
  check(account, 'Numeri nuovi: manca il conto di prova.');
  const { categories } = await send<{
    categories: {
      id: string;
      name: string;
      parentId: string | null;
      income: boolean;
      excluded: boolean;
    }[];
  }>(page, 'GET', 'bootstrap');
  const [grown, shrunk] = categories.filter(
    (item) => !item.parentId && !item.income && !item.excluded,
  );
  check(grown && shrunk, 'Numeri nuovi: mancano due categorie di spesa.');
  for (const [date, categoryId, amount] of [
    ['2020-11-10', grown.id, -20_00],
    ['2020-12-01', shrunk.id, -100_00],
    ['2020-12-20', grown.id, -900_00],
    ['2021-01-02', grown.id, -150_00],
  ] as const)
    await send(page, 'POST', 'transactions', {
      ...movement(account.id, date, { description: 'Numeri nuovi' }),
      categoryId,
      amount,
    });
  for (const [amount, nextDate] of [
    [-30_00, '2021-01-20'],
    // Fuori dal conto: il mese dopo, e un'entrata attesa.
    [-500_00, '2021-02-01'],
    [700_00, '2021-01-27'],
  ] as const)
    await send(page, 'POST', 'recurring', {
      id: crypto.randomUUID(),
      description: `Numeri nuovi ${nextDate}`,
      amount,
      accountId: account.id,
      categoryId: null,
      paidBy: null,
      frequency: 'monthly',
      nextDate,
      active: true,
      notes: '',
      matchText: null,
      variable: false,
      lastDate: null,
      remindDays: null,
    });

  // Solo il browser crede che sia quel giorno; le altre prove tengono il loro.
  const context = await page
    .context()
    .browser()!
    .newContext({
      viewport: page.viewportSize(),
      locale: 'it-IT',
      // Con ciò che il browser ricorda: il benvenuto è già stato chiuso.
      storageState: await page.context().storageState(),
    });
  try {
    const then = await context.newPage();
    then.on('pageerror', (error) => errors.push(error.message));
    then.on('console', (message) => {
      if (message.type() === 'error') errors.push(message.text());
    });
    await then.clock.setFixedTime(new Date('2021-01-02T12:00:00'));
    await then.goto(origin);
    const summary = then.getByRole('group', { name: 'Riepilogo' });
    await summary.waitFor();
    const read = async () =>
      ((await summary.textContent()) ?? '').replace(/\s+/g, ' ');

    const compare = summary.getByRole('button', { name: /cosa è cambiato$/ });
    const said = ((await compare.textContent()) ?? '').replace(/\s+/g, ' ');
    check(
      said.startsWith('+50,00 €') && said.includes('rispetto al 1–2 dic'),
      `Confronto: il 2 gennaio dice «${said}».`,
    );
    const { height } = (await compare.boundingBox())!;
    check(height >= 44, `Confronto: si tocca in ${height} punti.`);

    const cents = (text: string | undefined) =>
      Number((text ?? '').replace(/[^\d-]/g, ''));
    const now = await read();
    const amounts =
      /Saldo di oggi.*?(-?[\d.]+,\d\d) €.*?Da pagare entro fine mese ?([\d.]+,\d\d) €Ti (restano|mancano) ?([\d.]+,\d\d) €/.exec(
        now,
      );
    check(amounts, `Ti restano: non si legge in «${now}».`);
    const left = cents(amounts[4]) * (amounts[3] === 'restano' ? 1 : -1);
    check(
      cents(amounts[2]) === 30_00 && left === cents(amounts[1]) - 30_00,
      `Ti restano: «${now}» non è il saldo meno 30 €.`,
    );
    // Anche con la riga in più, i numeri stanno nel primo schermo.
    await firstScreen(then, origin, errors);
    const bar = (await then
      .getByRole('navigation', { name: 'Sezioni' })
      .boundingBox())!;
    const net = (await summary
      .getByText('Entrate meno uscite', { exact: true })
      .boundingBox())!;
    check(
      net.y + net.height <= bar.y,
      'Ti restano: la differenza esce dal primo schermo.',
    );

    await compare.click();
    const panel = then.getByRole('dialog', {
      name: 'Cosa è cambiato rispetto al 1–2 dicembre',
    });
    await panel.waitFor();
    const text = ((await panel.textContent()) ?? '').replace(/\s+/g, ' ');
    const [more = '', less = ''] = text.split('Hai speso di meno in');
    check(
      more.includes(`${grown.name}150,00 €, prima 0,00 €+150,00 €`) &&
        less.includes(`${shrunk.name}0,00 €, prima 100,00 €-100,00 €`),
      `Cosa è cambiato: «${text}».`,
    );
    await panel.getByRole('button', { name: 'Vedi in Analisi' }).click();
    await then.waitForURL(`${origin}/analisi`);

    await then.goto(origin);
    // Mancano 18 giorni: come in Scadenze, «Registra» non è in evidenza.
    await then.getByText('Numeri nuovi 2021-01-20').waitFor();
    check(
      !(await then
        .getByRole('button', { name: 'Registra Numeri nuovi 2021-01-20' })
        .count()),
      'Panoramica: «Registra» compare su una scadenza lontana.',
    );
    // Con il testo al 200% il mese non finisce sulle frecce.
    await then.addStyleTag({ content: 'html { font-size: 200% !important }' });
    const month = (await then
      .getByText('Gennaio 2021', { exact: true })
      .boundingBox())!;
    const [previous, next] = await Promise.all(
      ['Periodo precedente', 'Periodo successivo'].map(
        async (name) =>
          (await then.getByRole('button', { name }).boundingBox())!,
      ),
    );
    check(
      month.x >= previous!.x + previous!.width - 1 &&
        month.x + month.width <= next!.x + 1,
      'Testo al 200%: il mese si sovrappone alle frecce.',
    );

    // Con gli importi nascosti neanche il pannello mostra cifre.
    await then.goto(origin);
    await then
      .getByRole('button', { name: 'Nascondi importi' })
      .filter({ visible: true })
      .click();
    // Da capo: il passaggio animato mostra ancora un po' di cifre.
    await then.goto(origin);
    await compare.waitFor();
    const masked = await read();
    await compare.click();
    await panel.getByText('Hai speso di più in').waitFor();
    for (const text of [masked, (await panel.textContent()) ?? ''])
      check(
        !/\d\s?€/.test(text),
        `Numeri nuovi: con gli importi nascosti si legge «${text}».`,
      );
    await then.keyboard.press('Escape');
    await then
      .getByRole('button', { name: 'Mostra importi' })
      .filter({ visible: true })
      .click();

    // Dicembre è chiuso: si confronta intero, e non c'è nulla da pagare.
    await then.goto(origin);
    await then.getByRole('button', { name: 'Periodo precedente' }).click();
    await summary.getByText('rispetto a novembre').first().waitFor();
    check(
      /\+980,00 € ?rispetto a novembre/.test(await read()),
      `Mese chiuso: «${await read()}».`,
    );
    check(
      !/Ti (restano|mancano)|Da pagare/.test(await read()),
      'Ti restano: la riga c’è anche in un mese passato.',
    );
    await then.getByRole('button', { name: 'Periodo successivo' }).click();
    await summary.getByRole('link', { name: /^Da pagare/ }).click();
    await then.waitForURL(`${origin}/scadenze`);
  } finally {
    await context.close();
  }
};

// --- N1 · Numeri nuovi: fine -----------------------------------------------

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
    await welcome(page, origin, errors);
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

    // N2: da qui in poi il benvenuto è chiuso, e gli altri flussi non lo vedono.
    await firstVisit(page, origin, errors);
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
      // Panoramica (G2): prima degli altri, che lasciano cose da fare.
      firstScreen,
      toDoPanel,
      ...MOVEMENT_FLOWS,
      ...ACCOUNT_FLOWS,
      // G7
      slowStart,
      failedStart,
      bigText,
      touchAreas,
      otherPages,
      lateFirst,
      ...panels,
      // Gruppo G6.
      analysisStart,
      spokenCharts,
      ...FINISHING_FLOWS,
      ...VIEW_FLOWS,
      // N1: in fondo, perché lascia scadenze di un altro anno.
      newNumbers,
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
