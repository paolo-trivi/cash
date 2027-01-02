import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { childDebts, undecidedUses } from '../src/domain/children';
import type { Bootstrap, Transaction } from '../src/domain/model';
import { countedTransactions, totals } from '../src/domain/summary';
import { createApp } from '../worker/app';
import type { Env } from '../worker/env';
import { invite, meanwhile, ORIGIN, testEnv } from './helpers';

let env: Env;
let dispose: () => Promise<void>;
const app = createApp(
  async (request) => request.headers.get('X-Prova') ?? 'anna@example.com',
);

async function call<T = unknown>(
  method: string,
  path: string,
  body?: unknown,
  email = 'anna@example.com',
): Promise<{ status: number; body: T }> {
  const response = await app.request(
    `${ORIGIN}/api${path}`,
    {
      method,
      headers: {
        Origin: ORIGIN,
        'X-Prova': email,
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    },
    env,
  );
  const text = await response.text();
  return {
    status: response.status,
    body: (text ? JSON.parse(text) : undefined) as T,
  };
}
const bootstrap = async (email?: string) =>
  (await call<Bootstrap>('GET', '/bootstrap', undefined, email)).body;
const all = async () =>
  (
    await call<Transaction[]>(
      'GET',
      '/transactions?from=2000-01-01&to=2099-12-31',
    )
  ).body;
const create = async (path: string, body: unknown) => {
  const result = await call<{ id: string }>('POST', path, body);
  expect(result, JSON.stringify(result.body)).toMatchObject({ status: 201 });
  return result.body.id;
};
const account = (name: string, extra = {}) =>
  create('/accounts', {
    name,
    kind: 'bank',
    bank: null,
    ownerId: null,
    openingBalance: 0,
    archived: false,
    ...extra,
  });
const movement = (accountId: string, amount: number, extra = {}) => ({
  date: '2026-03-10',
  description: 'Spesa demo',
  amount,
  accountId,
  categoryId: null,
  paidBy: null,
  notes: '',
  excluded: false,
  ...extra,
});

beforeAll(async () => {
  ({ env, dispose } = await testEnv());
});
afterAll(() => dispose());
beforeEach(async () => {
  await env.DB.batch(
    [
      'transactions',
      'recurring',
      'budgets',
      'category_rules',
      'account_imports',
      'accounts',
    ].map((table) => env.DB.prepare(`DELETE FROM ${table}`)),
  );
});

describe('conti e movimenti', () => {
  it('calcola il saldo e registra chi inserisce e chi paga', async () => {
    const family = await account('Conto Famiglia', { openingBalance: 100_00 });
    await invite(env.DB, 'bruno@example.com');
    const bruno = (await bootstrap('bruno@example.com')).me;
    const id = await create(
      '/transactions',
      movement(family, -25_50, { categoryId: 'spesa', paidBy: bruno.id }),
    );
    const state = await bootstrap();
    expect(state.accounts[0]).toMatchObject({ balance: 74_50, count: 1 });
    expect(state.years).toEqual([2026]);
    const [item] = await all();
    expect(item).toMatchObject({
      id,
      paidBy: bruno.id,
      createdBy: state.me.id,
      excluded: false,
      imported: false,
    });
    await call('PUT', `/transactions/${id}`, movement(family, -30_00));
    expect((await bootstrap()).accounts[0]!.balance).toBe(70_00);
  });

  it('intesta conti a chi non entra in Cash', async () => {
    const [mine, card] = [await account('Conto'), await account('Carta')];
    const carla = await create('/members', {
      name: 'Carla',
      accountIds: [card],
    });
    const owners = async () =>
      Object.fromEntries(
        (await bootstrap()).accounts.map((item) => [item.id, item.ownerId]),
      );
    const state = await bootstrap();
    expect(state.members.find((item) => item.id === carla)).toEqual({
      id: carla,
      name: 'Carla',
      email: null,
      pendingEmail: null,
      child: false,
      birthDate: null,
    });
    expect(state.me.email).toBe('anna@example.com');
    expect(await owners()).toEqual({ [mine]: null, [card]: carla });
    expect(
      await call('POST', '/members', { name: 'carla', accountIds: [] }),
    ).toMatchObject({ status: 409 });
    await call('PUT', `/members/${carla}`, {
      name: 'Carla B.',
      accountIds: [mine],
    });
    expect(await owners()).toEqual({ [mine]: carla, [card]: null });

    // Chi entra con Access non si modifica né si elimina da qui.
    expect((await call('DELETE', `/members/${state.me.id}`)).status).toBe(404);
    const paid = await create(
      '/transactions',
      movement(mine, -5_00, { paidBy: carla }),
    );
    expect((await call('DELETE', `/members/${carla}`)).status).toBe(409);
    expect(await owners()).toEqual({ [mine]: carla, [card]: null });
    await call('POST', '/transactions/bulk', { action: 'delete', ids: [paid] });
    expect((await call('DELETE', `/members/${carla}`)).status).toBe(204);
    expect(await owners()).toEqual({ [mine]: null, [card]: null });
  });

  it('tiene a parte i conti dei figli', async () => {
    const mine = await account('Conto', { bank: 'Fineco' });
    const ada = await create('/members', {
      name: 'Ada',
      child: true,
      accountIds: [mine],
    });
    const cash = await account('Contanti Ada', {
      kind: 'cash',
      ownerId: ada,
      openingBalance: 150_00,
    });
    const children = async () =>
      (await bootstrap()).accounts
        .filter((item) => item.child)
        .map((item) => item.id)
        .sort();
    expect(await children()).toEqual([mine, cash].sort());
    expect(
      await call('POST', '/bank/connect', { accountId: mine }),
    ).toMatchObject({ status: 403 });

    const body = { name: 'Ada', accountIds: [cash] };
    // Una pagina aperta da prima non conosce la scelta: resta com'era.
    await call('PUT', `/members/${ada}`, body);
    expect(await children()).toEqual([cash]);
    const email = 'ada@example.com';
    expect(
      (await call('PUT', `/members/${ada}`, { ...body, child: true, email }))
        .status,
    ).toBe(400);
    await call('PUT', `/members/${ada}`, { ...body, child: false, email });
    expect(await children()).toEqual([]);
  });

  it('ricorda i soldi dei figli presi in prestito', async () => {
    const mine = await account('Conto', { openingBalance: 500_00 });
    const lia = await create('/members', {
      name: 'Lia',
      child: true,
      accountIds: [],
    });
    const hers = await account('Risparmi Lia', {
      ownerId: lia,
      openingBalance: 1000_00,
      inChildName: true,
    });
    const move = (from: string, to: string, amount: number, extra = {}) =>
      create('/transfers', {
        // Cash chiede solo dei movimenti recenti.
        date: new Date().toISOString().slice(0, 10),
        description: 'Passaggio demo',
        amount,
        fromAccountId: from,
        toAccountId: to,
        notes: '',
        ...extra,
      });
    const left = async () => {
      const { childMoves, accounts } = await bootstrap();
      return {
        left: childDebts(childMoves, accounts).get(lia)?.left ?? 0,
        open: undecidedUses(childMoves, accounts).map((item) => item.amount),
      };
    };
    // Mettere da parte non chiede niente; prendere sì.
    await move(mine, hers, 50_00);
    expect(await left()).toEqual({ left: 0, open: [] });
    await move(hers, mine, 300_00);
    expect(await left()).toEqual({ left: 0, open: [-300_00] });
    const rows = await all();
    const taken = rows.find((item) => item.amount === -300_00)!;
    const received = rows.find((item) => item.amount === 300_00)!;
    await call('POST', '/transactions/bulk', {
      action: 'childUse',
      // Il lato dei grandi non si segna.
      ids: [taken.id, received.id],
      childUse: 'loan',
    });
    expect(
      (await all()).find((item) => item.id === received.id)!.childUse,
    ).toBeNull();
    await move(mine, hers, 100_00, { childUse: 'repaid' });
    expect((await left()).left).toBe(200_00);

    // Anche una spesa pagata con i suoi soldi, e una pagina vecchia non la cambia.
    const spent = await create(
      '/transactions',
      movement(hers, -40_00, { childUse: 'loan' }),
    );
    const edit = (extra = {}) =>
      call('PUT', `/transactions/${spent}`, movement(hers, -40_00, extra));
    await edit();
    expect((await left()).left).toBe(240_00);
    await edit({ childUse: 'taken' });
    expect((await left()).left).toBe(200_00);
    expect(
      (
        await call(
          'POST',
          '/transactions',
          movement(hers, -1, { childUse: 'x' }),
        )
      ).status,
    ).toBe(400);

    // Eliminare il prestito chiude il debito.
    await call('POST', '/transactions/bulk', {
      action: 'delete',
      ids: [taken.id],
    });
    expect((await left()).left).toBe(0);

    const owned = async () =>
      (await bootstrap()).accounts.find((item) => item.id === hers)!;
    const body = {
      name: 'Risparmi Lia',
      kind: 'bank',
      bank: null,
      ownerId: lia,
      archived: false,
    };
    await call('PUT', `/accounts/${hers}`, body);
    expect((await owned()).inChildName).toBe(true);
    await call('PUT', `/accounts/${hers}`, { ...body, inChildName: null });
    expect((await owned()).inChildName).toBeNull();
  });

  it('al primo accesso ritrova la persona già aggiunta, senza doppioni', async () => {
    const card = await account('Carta');
    const dina = await create('/members', {
      name: 'Dina',
      email: ' Dina@Example.com',
      accountIds: [card],
    });
    const before = await bootstrap();
    expect(before.members.find((item) => item.id === dina)).toMatchObject({
      email: null,
      pendingEmail: 'dina@example.com',
    });
    expect(
      await call('POST', '/members', {
        name: 'Altra',
        email: 'dina@example.com',
        accountIds: [],
      }),
    ).toMatchObject({ status: 409 });
    // La pagina apre più richieste insieme, anche la prima volta.
    const [after] = await Promise.all([
      bootstrap('dina@example.com'),
      bootstrap('dina@example.com'),
    ]);
    expect(after.me).toEqual({
      id: dina,
      name: 'Dina',
      email: 'dina@example.com',
      pendingEmail: null,
      child: false,
      birthDate: null,
      home: '',
    });
    expect(after.members).toHaveLength(before.members.length);
    expect(after.accounts[0]!.ownerId).toBe(dina);
  });

  it('unisce chi è entrata prima di essere abbinata, solo con conferma', async () => {
    const card = await account('Carta');
    const body = { name: 'Elsa R.', accountIds: [card] };
    const holder = await create('/members', body);
    await create('/transactions', movement(card, -5_00, { paidBy: holder }));
    await env.DB.prepare(
      `INSERT INTO paypal_receipts (id, date, merchant, amount, member_id)
        VALUES ('ricevuta', '2026-01-10', 'Negozio', 500, ?)`,
    )
      .bind(holder)
      .run();
    await invite(env.DB, 'elsa@example.com');
    const elsa = (await bootstrap('elsa@example.com')).me;
    const merge = { ...body, email: 'elsa@example.com' };
    expect((await call('PUT', `/members/${holder}`, merge)).status).toBe(409);
    expect(
      (await call('PUT', `/members/${holder}`, { ...merge, merge: true }))
        .status,
    ).toBe(204);
    const state = await bootstrap();
    expect(state.members.some((item) => item.id === holder)).toBe(false);
    expect(state.accounts[0]!.ownerId).toBe(elsa.id);
    expect((await all())[0]!.paidBy).toBe(elsa.id);
    expect(
      await env.DB.prepare('SELECT member_id FROM paypal_receipts').first(
        'member_id',
      ),
    ).toBe(elsa.id);
  });

  it('salva il profilo di chi lo scrive e non tocca ciò che manca', async () => {
    const gina = 'gina@example.com';
    const put = (body: object) => call('PUT', '/me', body, gina);
    await invite(env.DB, gina);
    const { me } = await bootstrap(gina);
    const home = `di:${me.id}`;
    const body = { name: 'Gina', birthDate: '1990-05-20', home };
    expect((await put(body)).status).toBe(204);
    // Una pagina aperta da prima manda solo il nome.
    expect((await put({ name: 'Gina R.' })).status).toBe(204);
    expect((await bootstrap(gina)).me).toMatchObject({
      name: 'Gina R.',
      birthDate: '1990-05-20',
      home,
    });
    // La vista iniziale è personale: agli altri non arriva.
    const other = await bootstrap();
    expect(other.me.home).toBe('');
    expect(other.members.find((item) => item.id === me.id)).not.toHaveProperty(
      'home',
    );
    await put({ name: 'Gina', birthDate: null, home: '' });
    expect((await bootstrap(gina)).me).toMatchObject({
      birthDate: null,
      home: '',
    });
    for (const wrong of [
      { birthDate: '2999-01-01' },
      { birthDate: '1990-02-30' },
      { home: 'altro' },
    ])
      expect((await put({ name: 'Gina', ...wrong })).status).toBe(400);
  });

  it('tiene la data di nascita e la vista iniziale quando unisce due voci', async () => {
    const birthDate = '2015-03-01';
    const holder = await create('/members', {
      name: 'Ivo B.',
      birthDate,
      accountIds: [],
    });
    const list = async () => (await bootstrap()).members;
    await call('PUT', `/members/${holder}`, { name: 'Ivo B.', accountIds: [] });
    expect((await list()).find((item) => item.id === holder)).toMatchObject({
      birthDate,
    });
    const email = 'ivo@example.com';
    await invite(env.DB, email);
    const ivo = (await bootstrap(email)).me;
    await call('PUT', '/me', { name: 'Anna', home: `di:${holder}` });
    await call('PUT', `/members/${holder}`, {
      name: 'Ivo B.',
      birthDate,
      email,
      merge: true,
      accountIds: [],
    });
    expect((await bootstrap(email)).me.birthDate).toBe(birthDate);
    expect((await bootstrap()).me.home).toBe(`di:${ivo.id}`);
    await call('PUT', '/me', { name: 'Anna', home: '' });
  });

  it('non lascia prendere nel profilo il nome di un’altra persona', async () => {
    await create('/members', { name: 'Luca B.', accountIds: [] });
    const put = (body: object) => call('PUT', '/me', body);
    expect(await put({ name: 'luca b.' })).toMatchObject({
      status: 409,
      body: { error: 'Esiste già una persona con questo nome.' },
    });
    // Il proprio nome si può sempre salvare di nuovo, con il resto.
    expect((await put({ name: 'Anna', home: '' })).status).toBe(204);
    expect((await bootstrap()).me.name).toBe('Anna');
  });

  it('mette i conti nell’ordine scelto e i nuovi in fondo', async () => {
    const names = async () =>
      (await bootstrap()).accounts.map((item) => item.name);
    const b = await account('B');
    const a = await account('A');
    expect(await names()).toEqual(['A', 'B']);
    expect((await call('PUT', '/accounts/order', { ids: [b, a] })).status).toBe(
      204,
    );
    expect(await names()).toEqual(['B', 'A']);
    await account('0');
    expect(await names()).toEqual(['B', 'A', '0']);
  });

  it('accetta un mutuo con il debito residuo negativo', async () => {
    await account('Mutuo', { kind: 'loan', openingBalance: -1000_00 });
    expect((await bootstrap()).accounts[0]).toMatchObject({
      kind: 'loan',
      balance: -1000_00,
    });
  });

  it('rifiuta dati non validi con un messaggio in italiano', async () => {
    const id = await account('Conto');
    for (const extra of [
      { amount: 0 },
      { amount: 1.5 },
      { date: '2026-02-30' },
      { description: ' ' },
      { sconosciuto: 1 },
    ])
      expect(
        (await call('POST', '/transactions', { ...movement(id, -1), ...extra }))
          .status,
      ).toBe(400);
    expect(
      await call('POST', '/transactions', movement('non-esiste', -1)),
    ).toMatchObject({ status: 409 });
    expect(
      await call('POST', '/transactions', {
        ...movement(id, -1),
        date: 'ieri',
      }),
    ).toMatchObject({ body: { error: 'Data non valida.' } });
  });

  it('non elimina un conto usato e non accetta nomi doppi', async () => {
    const id = await account('Contanti');
    await create('/transactions', movement(id, -100));
    expect((await call('DELETE', `/accounts/${id}`)).status).toBe(409);
    expect(
      (
        await call('POST', '/accounts', {
          name: 'contanti',
          kind: 'cash',
          bank: null,
          ownerId: null,
          openingBalance: 0,
          archived: false,
        })
      ).status,
    ).toBe(409);
    await call('POST', '/transactions/bulk', {
      action: 'delete',
      ids: (await all()).map((item) => item.id),
    });
    expect((await call('DELETE', `/accounts/${id}`)).status).toBe(204);
  });

  it('modifica più movimenti insieme', async () => {
    const id = await account('Conto');
    const ids = [
      await create('/transactions', movement(id, -100)),
      await create('/transactions', movement(id, -200)),
    ];
    await call('POST', '/transactions/bulk', {
      action: 'category',
      ids,
      categoryId: 'svago',
    });
    await call('POST', '/transactions/bulk', {
      action: 'excluded',
      ids,
      excluded: true,
    });
    expect(
      (await all()).every(
        (item) => item.categoryId === 'svago' && item.excluded,
      ),
    ).toBe(true);
  });
});

describe('saldo di un conto', () => {
  const edit = (id: string, extra: object = {}) =>
    call('PUT', `/accounts/${id}`, {
      name: 'Banca nuova',
      kind: 'bank',
      bank: null,
      ownerId: null,
      archived: false,
      ...extra,
    });
  const saved = async () => (await bootstrap()).accounts[0]!;

  // Il browser mostra dati vecchi: nel frattempo è arrivato un movimento.
  it('cambiare il nome non tocca il saldo', async () => {
    const bank = await account('Banca', { openingBalance: 100_00 });
    await create('/transactions', movement(bank, -40_00));
    expect((await edit(bank)).status).toBe(204);
    expect(await saved()).toMatchObject({
      name: 'Banca nuova',
      openingBalance: 100_00,
      balance: 60_00,
    });
  });

  it('il saldo scritto è quello che resta, con i movimenti di adesso', async () => {
    const bank = await account('Banca', { openingBalance: 100_00 });
    await create('/transactions', movement(bank, -40_00));
    expect((await edit(bank, { balance: 200_00 })).status).toBe(204);
    expect(await saved()).toMatchObject({
      openingBalance: 240_00,
      balance: 200_00,
    });
    // Il saldo di partenza non si manda più: lo calcola il server.
    expect((await edit(bank, { openingBalance: 1 })).status).toBe(400);
  });
});

describe('mutui e investimenti', () => {
  it('un movimento scritto a mano cambia il saldo, non entrate e uscite', async () => {
    const loan = await account('Mutuo', {
      kind: 'loan',
      openingBalance: -1000_00,
    });
    const fund = await account('Fondo', { kind: 'investment' });
    const paid = await create('/transactions', movement(loan, 100_00));
    await create('/transactions', movement(fund, 20_00));
    const rows = await all();
    expect(rows.map((item) => item.excluded)).toEqual([true, true]);
    expect(totals(countedTransactions(rows, []), [])).toMatchObject({
      income: 0,
      expense: 0,
    });
    const { accounts } = await bootstrap();
    expect(
      [loan, fund].map(
        (id) => accounts.find((item) => item.id === id)!.balance,
      ),
    ).toEqual([-900_00, 20_00]);
    // Chi vuole contarlo lo riapre e toglie l'esclusione.
    await call('PUT', `/transactions/${paid}`, movement(loan, 100_00));
    expect((await all()).find((item) => item.id === paid)!.excluded).toBe(
      false,
    );
  });

  it('confermare la scadenza di un mutuo non la conta fra le uscite', async () => {
    const loan = await account('Mutuo', {
      kind: 'loan',
      openingBalance: -1000_00,
    });
    const id = await create('/recurring', {
      description: 'Rata',
      amount: 100_00,
      accountId: loan,
      categoryId: null,
      paidBy: null,
      frequency: 'monthly',
      nextDate: '2026-01-31',
      active: true,
      notes: '',
      matchText: null,
      variable: false,
      lastDate: null,
    });
    const reply = await call('POST', `/recurring/${id}/confirm`, {
      dueDate: '2026-01-31',
      date: '2026-01-31',
      amount: 100_00,
    });
    expect(reply.status).toBe(204);
    expect((await all()).map((item) => item.excluded)).toEqual([true]);
  });
});

describe('ricalcoli dopo un salvataggio', () => {
  it('se uno non riesce, il salvataggio resta riuscito', async () => {
    const accountId = await account('Conto');
    // Il primo lavoro in blocco dopo il salvataggio è il ricalcolo delle scadenze.
    const restore = meanwhile(env, () => Promise.reject(new Error('guasto')));
    try {
      const reply = await call('POST', '/recurring', {
        description: 'Affitto demo',
        amount: -600_00,
        accountId,
        categoryId: null,
        paidBy: null,
        frequency: 'monthly',
        nextDate: '2999-01-31',
        active: true,
        notes: '',
        matchText: null,
        variable: false,
        lastDate: null,
      });
      expect(reply.status).toBe(201);
    } finally {
      restore();
    }
    expect((await bootstrap()).recurring).toHaveLength(1);
  });
});

describe('salvataggi ripetuti', () => {
  // La risposta si perde, la finestra resta aperta e la persona riprova.
  it('ripetere lo stesso salvataggio non crea un doppione', async () => {
    const bank = await account('Banca', { openingBalance: 100_00 });
    const id = crypto.randomUUID();
    const body = { ...movement(bank, -40_00), id };
    expect(await create('/transactions', body)).toBe(id);
    expect(await create('/transactions', body)).toBe(id);
    // Anche due richieste arrivate insieme.
    const other = { ...movement(bank, -1_00), id: crypto.randomUUID() };
    const both = await Promise.all([
      call('POST', '/transactions', other),
      call('POST', '/transactions', other),
    ]);
    expect(both.map((item) => item.status)).toEqual([201, 201]);
    expect(await all()).toHaveLength(2);
    expect((await bootstrap()).accounts[0]!.balance).toBe(59_00);
  });

  it('dopo un salvataggio riuscito, dati diversi non si perdono in silenzio', async () => {
    const bank = await account('Banca');
    const id = crypto.randomUUID();
    await create('/transactions', { ...movement(bank, -40_00), id });
    const changed = await call<{ error: string }>('POST', '/transactions', {
      ...movement(bank, -45_00),
      id,
    });
    expect(changed.status).toBe(409);
    expect(changed.body.error).toMatch(/già stato salvato/);
    // Nemmeno un'altra persona può riusare lo stesso id.
    await invite(env.DB, 'bruno@example.com');
    expect(
      (
        await call(
          'POST',
          '/transactions',
          { ...movement(bank, -40_00), id },
          'bruno@example.com',
        )
      ).status,
    ).toBe(409);
    expect((await all()).map((item) => item.amount)).toEqual([-40_00]);
    expect(
      (await call('PUT', `/transactions/${id}`, { ...movement(bank, -1), id }))
        .status,
    ).toBe(400);
  });

  it('ripetere un trasferimento non lo raddoppia', async () => {
    const bank = await account('Banca', { openingBalance: 500_00 });
    const cash = await account('Contanti', { kind: 'cash' });
    const transfer = (amount: number, id: string) => ({
      date: '2026-03-01',
      description: 'Prelievo',
      amount,
      fromAccountId: bank,
      toAccountId: cash,
      notes: '',
      id,
    });
    const id = crypto.randomUUID();
    expect(await create('/transfers', transfer(50_00, id))).toBe(id);
    expect(await create('/transfers', transfer(50_00, id))).toBe(id);
    expect((await call('POST', '/transfers', transfer(60_00, id))).status).toBe(
      409,
    );
    const other = crypto.randomUUID();
    const both = await Promise.all([
      call('POST', '/transfers', transfer(10_00, other)),
      call('POST', '/transfers', transfer(10_00, other)),
    ]);
    expect(both.map((item) => item.status)).toEqual([201, 201]);
    expect(await all()).toHaveLength(4);
    expect((await bootstrap()).accounts.map((item) => item.balance)).toEqual([
      440_00, 60_00,
    ]);
  });
});

describe('scadenze ripetute', () => {
  it('riprovare a salvare una scadenza nuova non ne crea due', async () => {
    const accountId = await account('Conto');
    const due = (description: string, id: string) => ({
      description,
      amount: -600_00,
      accountId,
      categoryId: 'casa-mutuo',
      paidBy: null,
      frequency: 'monthly',
      nextDate: '2999-01-31',
      active: true,
      notes: '',
      matchText: null,
      variable: false,
      lastDate: null,
      id,
    });
    const id = crypto.randomUUID();
    expect(await create('/recurring', due('Affitto demo', id))).toBe(id);
    // Il secondo passo era fallito: la persona corregge e salva di nuovo.
    expect(await create('/recurring', due('Affitto casa', id))).toBe(id);
    expect(
      (await bootstrap()).recurring.map((item) => item.description),
    ).toEqual(['Affitto casa']);
  });
});

describe('trasferimenti', () => {
  it('sposta denaro senza cambiare il totale e resta coerente', async () => {
    const bank = await account('Banca', { openingBalance: 500_00 });
    const cash = await account('Contanti', { kind: 'cash' });
    await create('/transfers', {
      date: '2026-03-01',
      description: 'Prelievo',
      amount: 50_00,
      fromAccountId: bank,
      toAccountId: cash,
      notes: '',
    });
    expect((await bootstrap()).accounts.map((item) => item.balance)).toEqual([
      450_00, 50_00,
    ]);
    // Ogni lato dice qual è l'altro conto.
    expect(
      (await all())
        .map((item) => [item.amount, item.accountId, item.transferAccountId])
        .sort(),
    ).toEqual([
      [-50_00, bank, cash],
      [50_00, cash, bank],
    ]);
    const [side] = await all();
    expect(
      (
        await call(
          'PUT',
          `/transactions/${side!.id}`,
          movement(side!.accountId, -1),
        )
      ).status,
    ).toBe(409);
    await call('POST', '/transactions/bulk', {
      action: 'delete',
      ids: [side!.id],
    });
    expect(await all()).toEqual([]);
  });

  it('collega due movimenti opposti e completa quello mancante', async () => {
    const bank = await account('Banca');
    const cash = await account('Contanti');
    const out = await create('/transactions', movement(bank, -50_00));
    const wrong = await create('/transactions', movement(cash, 49_00));
    const into = await create('/transactions', movement(cash, 50_00));
    const link = (firstId: string, secondId: string) =>
      call('POST', '/transfers/link', { firstId, secondId });
    expect((await link(out, wrong)).status).toBe(409);
    const linked = await link(out, into);
    expect(linked.status).toBe(201);
    expect((await link(out, into)).status).toBe(409);
    await call('DELETE', `/transfers/${(linked.body as { id: string }).id}`);
    expect((await all()).every((item) => !item.transferId)).toBe(true);

    await create('/transfers/from-transaction', {
      transactionId: out,
      accountId: cash,
    });
    const pair = (await all()).filter((item) => item.transferId);
    expect(pair.map((item) => item.amount).sort()).toEqual([-50_00, 50_00]);
  });
});

describe('categorie, regole e budget', () => {
  it('ammette un solo livello di sottocategorie', async () => {
    const category = (name: string, parentId: string | null) => ({
      name,
      parentId,
      icon: null,
      excluded: false,
    });
    expect(
      (await call('POST', '/categories', category('Troppo', 'casa-mutuo')))
        .status,
    ).toBe(409);
    expect(
      (await call('PUT', '/categories/casa', category('Casa', 'auto'))).status,
    ).toBe(409);
    expect((await call('DELETE', '/categories/casa')).status).toBe(409);
    const id = await create('/categories', category('Giardino', 'casa'));
    expect((await call('DELETE', `/categories/${id}`)).status).toBe(204);
  });

  it('una categoria principale è di spesa o di entrate, e lo resta', async () => {
    const category = (name: string, extra: object = {}) => ({
      name,
      parentId: null as string | null,
      icon: null,
      excluded: false,
      ...extra,
    });
    const income = async (id: string) =>
      (await bootstrap()).categories.find((item) => item.id === id)!.income;
    expect(await income('entrate')).toBe(true);
    expect(await income('casa')).toBe(false);
    const id = await create(
      '/categories',
      category('Affitti', { income: true }),
    );
    expect(await income(id)).toBe(true);
    // Una scheda rimasta aperta non manda il campo: il tipo non cambia.
    await call('PUT', `/categories/${id}`, category('Affitti incassati'));
    expect(await income(id)).toBe(true);
    await call(
      'PUT',
      `/categories/${id}`,
      category('Affitti', { income: false }),
    );
    expect(await income(id)).toBe(false);
    // Una sottocategoria segue la principale: il suo tipo non si salva.
    const child = await create(
      '/categories',
      category('Figlia', { parentId: 'casa', income: true }),
    );
    expect(await income(child)).toBe(false);
  });

  it('applica la regola nuova solo ai movimenti senza categoria', async () => {
    const id = await account('Conto');
    await create(
      '/transactions',
      movement(id, -1000, { description: 'SUPER-MERCATO Demo 12' }),
    );
    await create(
      '/transactions',
      movement(id, -2000, {
        description: 'Supermercato demo',
        categoryId: 'regali',
      }),
    );
    const result = await call<{ applied: number }>('POST', '/rules', {
      matchText: 'supermercato demo',
      categoryId: 'spesa',
    });
    expect(result.body.applied).toBe(1);
    expect((await all()).map((item) => item.categoryId).sort()).toEqual([
      'regali',
      'spesa',
    ]);
  });

  it('sostituisce il budget dello stesso mese', async () => {
    for (const amount of [100_00, 150_00])
      await call('PUT', '/budgets', {
        categoryId: 'spesa',
        month: '2026-03',
        amount,
      });
    expect((await bootstrap()).budgets).toEqual([
      { categoryId: 'spesa', month: '2026-03', amount: 150_00 },
    ]);
  });
});

describe('scadenze ricorrenti', () => {
  it('registra una volta sola e torna alla fine del mese', async () => {
    const accountId = await account('Conto');
    const id = await create('/recurring', {
      description: 'Affitto demo',
      amount: -600_00,
      accountId,
      categoryId: 'casa-mutuo',
      paidBy: null,
      frequency: 'monthly',
      nextDate: '2026-01-31',
      active: true,
      notes: '',
      matchText: null,
      variable: false,
      lastDate: null,
    });
    const confirm = (dueDate: string) =>
      call('POST', `/recurring/${id}/confirm`, {
        dueDate,
        date: dueDate,
        amount: -610_00,
      });
    expect((await confirm('2026-01-31')).status).toBe(204);
    expect((await confirm('2026-01-31')).status).toBe(409);
    expect((await bootstrap()).recurring[0]!.nextDate).toBe('2026-02-28');
    expect(
      (await call('POST', `/recurring/${id}/skip`, { dueDate: '2026-02-28' }))
        .status,
    ).toBe(204);
    expect((await bootstrap()).recurring[0]!.nextDate).toBe('2026-03-31');
    expect(await all()).toHaveLength(1);
  });
});

describe('importazione', () => {
  const row = (accountId: string, extra = {}) => ({
    ...movement(accountId, -10_00),
    transferId: null,
    ...extra,
  });

  it('dice che il movimento c’è già, non che esiste un nome uguale', async () => {
    const first = await account('Conto');
    const second = await account('Altro conto');
    for (const accountId of [first, second])
      await call('POST', '/imports', {
        fileName: 'demo.csv',
        rows: [row(accountId)],
        coverage: { accountId, from: '2026-03-01', to: '2026-03-31' },
      });
    const moved = (await all()).find((item) => item.accountId === first)!;
    // Spostato nell'altro conto sarebbe lo stesso movimento due volte.
    expect(
      await call('PUT', `/transactions/${moved.id}`, {
        ...movement(second, -10_00),
        date: moved.date,
        description: moved.description,
      }),
    ).toMatchObject({
      status: 409,
      body: { error: 'Questo movimento c’è già nel conto.' },
    });
    expect(
      await call('POST', '/accounts', {
        name: 'conto',
        kind: 'bank',
        bank: null,
        ownerId: null,
        openingBalance: 0,
        archived: false,
      }),
    ).toMatchObject({
      status: 409,
      body: { error: 'Esiste già una voce con questo nome.' },
    });
  });

  it('conserva i doppioni legittimi e non ripete quelli già presenti', async () => {
    const accountId = await account('Conto');
    const send = (rows: unknown[]) =>
      call<{ added: number; present: number }>('POST', '/imports', {
        fileName: 'demo.csv',
        rows,
        coverage: { accountId, from: '2026-03-01', to: '2026-03-31' },
      });
    const twins = [row(accountId), row(accountId)];
    expect((await send(twins)).body).toEqual({ added: 2, present: 0 });
    expect((await send(twins)).body).toEqual({ added: 0, present: 2 });
    expect((await send([...twins, row(accountId)])).body).toEqual({
      added: 1,
      present: 2,
    });
    const state = await bootstrap();
    expect(state.imports).toHaveLength(3);
    expect(state.accounts[0]!.balance).toBe(-30_00);
  });

  it('importa più blocchi e scioglie i trasferimenti a metà', async () => {
    const accountId = await account('Conto');
    const rows = Array.from({ length: 1201 }, (_, index) =>
      row(accountId, {
        description: `Riga ${index}`,
        transferId: index ? null : crypto.randomUUID(),
      }),
    );
    expect(
      (
        await call('POST', '/imports', {
          fileName: 'a.csv',
          rows,
          coverage: null,
        })
      ).body,
    ).toEqual({ added: 1201, present: 0 });
    expect((await all()).some((item) => item.transferId)).toBe(false);
  });

  it('è atomica: una riga con un conto inesistente non lascia tracce', async () => {
    const accountId = await account('Conto');
    expect(
      (
        await call('POST', '/imports', {
          fileName: 'a.csv',
          rows: [row(accountId), row('non-esiste')],
          coverage: null,
        })
      ).status,
    ).toBe(409);
    expect(await all()).toEqual([]);
  });
});
