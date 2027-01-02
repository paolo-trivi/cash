import { readFileSync } from 'node:fs';
import { importJWK, jwtVerify } from 'jose';
import { afterAll, afterEach, beforeAll, expect, it, vi } from 'vitest';
import type { PushPrefs, PushState, Recurring } from '../src/domain/model';
import { notices, type NoticeData } from '../src/domain/notices';
import { readState } from '../worker/api';
import { createApp } from '../worker/app';
import { BANKS_CRON, DAILY_CRON } from '../worker/automation';
import type { Env } from '../worker/env';
import { NOTIFY_CRON, notifyHour } from '../worker/notifications';
import { encrypt, fromBase64Url, toBase64Url } from '../worker/web-push';
import { invite, ORIGIN, testEnv } from './helpers';

const ALL: PushPrefs = {
  due: true,
  increase: true,
  budget: true,
  bank: true,
  amounts: false,
  dueDays: [3],
  hour: 8,
};
const TODAY = '2027-01-05';
const expense = (value: Partial<Recurring>): Recurring => ({
  id: 'r',
  description: 'Palestra',
  amount: -3000,
  accountId: 'comune',
  categoryId: null,
  paidBy: null,
  frequency: 'monthly',
  nextDate: '2027-02-20',
  active: true,
  notes: '',
  matchText: null,
  variable: false,
  lastDate: null,
  paidDate: null,
  previousAmount: null,
  changedDate: null,
  remindDays: null,
  ...value,
});
const data = (value: Partial<NoticeData>): NoticeData => ({
  recurring: [],
  accounts: [
    { id: 'comune', ownerId: null },
    { id: 'suo', ownerId: 'bruno' },
  ],
  connections: [],
  budgets: [],
  ...value,
});
const forAnna = (
  value: Partial<NoticeData>,
  prefs: Partial<PushPrefs> = {},
  sent: string[] = [],
) => notices(data(value), 'anna', { ...ALL, ...prefs }, new Set(sent), TODAY);

it('ricorda ai genitori le scadenze dei figli', () => {
  const accounts = [{ id: 'figlio', ownerId: 'ada', child: true }];
  const recurring = [
    expense({ id: '1', nextDate: TODAY, accountId: 'figlio' }),
  ];
  expect(forAnna({ accounts, recurring })).toHaveLength(1);
});

it('ricorda le scadenze vicine, non quelle dei conti di altri', () => {
  const recurring = [
    expense({ id: '1', description: 'Mutuo', nextDate: '2027-01-08' }),
    expense({ id: '2', description: 'Fibra', nextDate: '2027-01-06' }),
    expense({ id: '3', nextDate: '2027-01-09' }),
    expense({ id: '4', nextDate: '2027-01-04' }),
    expense({ id: '5', nextDate: TODAY, accountId: 'suo' }),
    expense({ id: '6', nextDate: TODAY, active: false }),
    expense({ id: '7', nextDate: TODAY, amount: 3000 }),
  ];
  const [notice, ...rest] = forAnna({ recurring });
  expect(rest).toEqual([]);
  expect(notice).toEqual({
    kind: 'due',
    title: '2 scadenze in arrivo',
    body: 'Fibra: domani\nMutuo: venerdì 8',
    path: '/scadenze',
    keys: ['2:2027-01-06', '1:2027-01-08'].flatMap((key) =>
      [3, 7, 14, 30].map((days) => `due:${key}:${days}`),
    ),
  });
  expect(forAnna({ recurring }, { amounts: true })[0]!.body).toContain(
    'Fibra: domani, 30,00\u00a0€',
  );
  expect(forAnna({ recurring }, {}, notice!.keys)).toEqual([]);
  expect(forAnna({ recurring }, { due: false })).toEqual([]);
});

it('segue i giorni scelti, in generale o per una scadenza', () => {
  const at = (nextDate: string, value: Partial<Recurring> = {}) => ({
    recurring: [expense({ nextDate, ...value })],
  });
  const days = { dueDays: [1, 7] };
  const [far] = forAnna(at('2027-01-12'), days);
  expect(far!.body).toBe('Palestra: martedì 12 gennaio');
  expect(forAnna(at('2027-01-13'), days)).toEqual([]);
  expect(forAnna(at('2027-01-12'), { dueDays: [] })).toEqual([]);
  // Più vicino si ripete, ma allungare l'anticipo non fa ridire la stessa cosa.
  const told = (lead: number) => [`due:r:2027-01-06:${lead}`];
  expect(forAnna(at('2027-01-06'), days, told(7))).toHaveLength(1);
  const [near] = forAnna(at('2027-01-06'), days);
  expect(forAnna(at('2027-01-06'), { dueDays: [14] }, near!.keys)).toEqual([]);

  expect(forAnna(at('2027-01-06', { remindDays: -1 }))).toEqual([]);
  expect(forAnna(at('2027-01-08', { remindDays: 1 }))).toEqual([]);
  expect(forAnna(at('2027-02-04', { remindDays: 30 }))).toHaveLength(1);
  expect(
    forAnna(at('2027-01-06', { remindDays: 1, amount: 3000 })),
  ).toHaveLength(1);
});

it('ricorda una scadenza non attiva solo se richiesto', () => {
  const recurring = [
    expense({
      description: 'Dominio',
      active: false,
      remindDays: 7,
      nextDate: '2027-01-12',
      lastDate: '2027-01-11',
    }),
  ];
  expect(forAnna({ recurring })[0]!.body).toBe(
    'Dominio (non attiva): martedì 12 gennaio',
  );
  expect(forAnna({ recurring }, { due: false })).toEqual([]);
  expect(
    forAnna({ recurring: [{ ...recurring[0]!, nextDate: '2027-01-04' }] }),
  ).toEqual([]);
});

it('accorcia gli elenchi lunghi ma li considera detti per intero', () => {
  const recurring = Array.from({ length: 6 }, (_, index) =>
    expense({ id: String(index), nextDate: TODAY }),
  );
  const [notice] = forAnna({ recurring });
  expect(notice!.body.split('\n')).toHaveLength(4);
  expect(notice!.body).toMatch(/e altre 3$/);
  expect(notice!.keys).toHaveLength(6 * 4);
});

it('avvisa dei rincari veri e recenti', () => {
  const recurring = [
    expense({
      amount: -1399,
      previousAmount: -1299,
      changedDate: '2027-01-02',
    }),
    // Due centesimi di cambio, un ribasso, un rincaro vecchio.
    expense({ id: 'a', previousAmount: -2998, changedDate: '2027-01-02' }),
    expense({ id: 'b', previousAmount: -4000, changedDate: '2027-01-02' }),
    expense({ id: 'c', previousAmount: -2000, changedDate: '2026-12-01' }),
  ];
  const [notice] = forAnna({ recurring }, { amounts: true });
  expect(notice!.keys).toEqual(['increase:r:-1299:-1399']);
  expect(notice!.body).toBe('Palestra: da 12,99\u00a0€ a 13,99\u00a0€');
  expect(forAnna({ recurring })[0]!.body).toBe('Palestra');
});

it('segue i budget dall’80% e non torna indietro dopo averli superati', () => {
  const budget = (spent: number) => ({
    budgets: [{ categoryId: 'c', name: 'Ristoranti', budget: 10_000, spent }],
  });
  expect(forAnna(budget(7_999))).toEqual([]);
  const [near] = forAnna(budget(8_500));
  expect(near!.body).toBe('Ristoranti: 85% speso');
  const [over] = forAnna(budget(12_000), { amounts: true }, near!.keys);
  expect(over!.body).toBe('Ristoranti: superato di 20,00\u00a0€');
  expect(forAnna(budget(9_000), {}, over!.keys)).toEqual([]);
});

it('avvisa della banca solo chi la può rinnovare, sempre più da vicino', () => {
  const bank = (validUntil: string, memberId = 'anna') => ({
    connections: [
      {
        id: 'l',
        bank: 'Banca',
        memberId,
        validUntil: `${validUntil}T10:00:00.000Z`,
        lastSyncAt: null,
        lastError: null,
      },
    ],
  });
  expect(forAnna(bank('2027-01-20'))).toEqual([]);
  expect(forAnna(bank('2027-01-19', 'bruno'))).toEqual([]);
  const [first] = forAnna(bank('2027-01-19'));
  expect(first!.body).toBe('Banca: l’autorizzazione scade tra 14 giorni');
  expect(forAnna(bank('2027-01-19'), {}, first!.keys)).toEqual([]);
  expect(forAnna(bank('2027-01-06'))[0]!.body).toMatch(/scade domani$/);
  const [last] = forAnna(bank('2027-01-01'));
  expect(last!.body).toMatch(/è scaduta$/);
  expect(last!.keys).toHaveLength(3);
});

it('cifra come nell’esempio della RFC 8291', async () => {
  const publicKey =
    'BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8';
  const point = fromBase64Url(publicKey);
  const curve = { name: 'ECDH', namedCurve: 'P-256' };
  const pair = {
    publicKey: await crypto.subtle.importKey('raw', point, curve, true, []),
    privateKey: await crypto.subtle.importKey(
      'jwk',
      {
        kty: 'EC',
        crv: 'P-256',
        x: toBase64Url(point.slice(1, 33)),
        y: toBase64Url(point.slice(33)),
        d: 'yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw',
      },
      curve,
      true,
      ['deriveBits'],
    ),
  } as CryptoKeyPair;
  const body = await encrypt(
    'When I grow up, I want to be a watermelon',
    {
      p256dh:
        'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4',
      auth: 'BTBZMqHH6r4Tts7J_aSIgg',
    },
    fromBase64Url('DGv6ra1nlYgDCS1FRnbzlw'),
    pair,
  );
  expect(toBase64Url(body)).toBe(
    'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN',
  );
});

it('avvisa se una banca non si aggiorna più, una volta per soglia', () => {
  const bank = (lastSyncAt: string | null, extra = {}) => ({
    connections: [
      {
        id: 'l',
        bank: 'Banca',
        memberId: 'anna',
        validUntil: '2027-03-01T10:00:00.000Z',
        lastSyncAt,
        lastError: null,
        ...extra,
      },
    ],
  });
  // Due giorni possono essere un fine settimana storto: niente avviso.
  expect(forAnna(bank('2027-01-03 05:15:00'))).toEqual([]);
  expect(forAnna(bank(null))).toEqual([]);
  const [first] = forAnna(bank('2027-01-01 05:15:00'));
  expect(first).toMatchObject({
    kind: 'bank',
    title: 'Aggiornamenti fermi',
    body: 'Banca: non si aggiorna da 4 giorni',
    keys: ['bank-stale:l:2027-01-01:3'],
  });
  // Detto una volta, non si ripete ogni mattina.
  expect(forAnna(bank('2027-01-01 05:15:00'), {}, first!.keys)).toEqual([]);
  // A due settimane lo ridice, e comprende la soglia di prima.
  const [later] = forAnna(bank('2026-12-20 05:15:00'), {}, [
    'bank-stale:l:2026-12-20:3',
  ]);
  expect(later!.body).toBe('Banca: non si aggiorna da 16 giorni');
  expect(later!.keys).toEqual([
    'bank-stale:l:2026-12-20:14',
    'bank-stale:l:2026-12-20:3',
  ]);
  // Solo a chi la può rinnovare, e non se è scaduta: c'è già quell'avviso.
  expect(forAnna(bank('2027-01-01 05:15:00', { memberId: 'bruno' }))).toEqual(
    [],
  );
  const [expired] = forAnna(
    bank('2027-01-01 05:15:00', { validUntil: '2027-01-02T10:00:00.000Z' }),
  );
  expect(expired!.title).toBe('Banca da rinnovare');
  expect(expired!.body).toBe('Banca: l’autorizzazione è scaduta');
});

it('avvisa se il prezzo di un titolo è fermo', () => {
  const bond = (value = {}) => ({
    accounts: [
      {
        id: 'btp',
        ownerId: null,
        name: 'BTP Valore',
        kind: 'investment' as const,
        isin: 'IT0005583486',
        nominal: 1000_00,
        archived: false,
        quotedAt: '2026-12-30 05:15:00',
        maturity: '2030-01-01',
        ...value,
      },
    ],
  });
  const [notice] = forAnna(bond());
  expect(notice).toMatchObject({
    kind: 'bank',
    title: 'Aggiornamenti fermi',
    body: 'Prezzo di «BTP Valore» fermo dal 30 dicembre',
    keys: ['quote-stale:btp:2026-12-30:3'],
  });
  expect(forAnna(bond(), {}, notice!.keys)).toEqual([]);
  expect(forAnna(bond({ quotedAt: '2027-01-04 05:15:00' }))).toEqual([]);
  // Un titolo scaduto, archiviato, di altri o scritto a mano non ha un prezzo.
  expect(forAnna(bond({ maturity: '2027-01-01' }))).toEqual([]);
  expect(forAnna(bond({ archived: true }))).toEqual([]);
  expect(forAnna(bond({ ownerId: 'bruno' }))).toEqual([]);
  expect(forAnna(bond({ isin: null }))).toEqual([]);
  expect(forAnna(bond(), { bank: false })).toEqual([]);
});

it('gli orari di banche e notifiche sono quelli pubblicati', () => {
  const [, list] = /"crons":\s*\[([^\]]*)\]/.exec(
    readFileSync('wrangler.jsonc', 'utf8'),
  )!;
  const crons = [...list!.matchAll(/"([^"]+)"/g)].map((match) => match[1]!);
  // Un orario che il codice non conosce farebbe il lavoro del mattino.
  expect(crons.toSorted()).toEqual(
    [DAILY_CRON, BANKS_CRON, NOTIFY_CRON].toSorted(),
  );
});

let env: Env;
let dispose: () => Promise<void>;
beforeAll(async () => {
  ({ env, dispose } = await testEnv());
});
afterAll(() => dispose());
afterEach(() => vi.unstubAllGlobals());

const PHONE = 'https://web.push.apple.com/telefono';
const keys = {
  p256dh:
    'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4',
  auth: 'BTBZMqHH6r4Tts7J_aSIgg',
};
const call = (who: string, method: string, path: string, body: object) =>
  createApp(async () => `${who}@example.com`).request(
    `${ORIGIN}/api${path}`,
    {
      method,
      headers: { Origin: ORIGIN, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    },
    env,
  );
const activate = (who: string, endpoint = PHONE) =>
  call(who, 'PUT', '/push/device', { endpoint, ...keys, prefs: ALL });
const stateOf = async (who: string, endpoint: string | null = PHONE) =>
  (
    await call(who, 'POST', '/push/state', { endpoint })
  ).json() as Promise<PushState>;
const answer = (status: number) => {
  const fetch = vi.fn<(url: string, init: RequestInit) => Promise<Response>>(
    async () => new Response(status < 300 ? null : 'motivo', { status }),
  );
  vi.stubGlobal('fetch', fetch);
  return fetch;
};
const devices = () =>
  env.DB.prepare('SELECT count(*) AS n FROM push_devices').first<number>('n');

it('attiva, prova, cambia persona e disattiva un dispositivo', async () => {
  const { publicKey, prefs } = await stateOf('anna', null);
  expect(prefs).toBeNull();
  expect(fromBase64Url(publicKey)).toHaveLength(65);
  await invite(env.DB, 'bruno@example.com');
  expect((await stateOf('bruno', null)).publicKey).toBe(publicKey);

  for (const endpoint of [
    'https://example.com/x',
    'http://web.push.apple.com/x',
    'https://push.apple.com.example.com/x',
  ])
    expect((await activate('anna', endpoint)).status).toBe(400);
  expect((await activate('anna')).status).toBe(204);
  expect((await stateOf('anna')).prefs).toEqual(ALL);

  const fetch = answer(201);
  expect(
    (await call('anna', 'POST', '/push/test', { endpoint: PHONE })).status,
  ).toBe(204);
  const [url, init] = fetch.mock.calls[0]!;
  expect(url).toBe(PHONE);
  const [, token, key] = /^vapid t=(.+), k=(.+)$/.exec(
    new Headers(init.headers).get('Authorization')!,
  )!;
  expect(key).toBe(publicKey);
  const point = fromBase64Url(publicKey);
  const { payload } = await jwtVerify(
    token!,
    await importJWK(
      {
        kty: 'EC',
        crv: 'P-256',
        x: toBase64Url(point.slice(1, 33)),
        y: toBase64Url(point.slice(33)),
      },
      'ES256',
    ),
    { audience: 'https://web.push.apple.com' },
  );
  expect(payload.sub).toBe(ORIGIN);

  // Un'altra persona non vede né usa il dispositivo, finché non lo attiva lei.
  expect((await stateOf('bruno')).prefs).toBeNull();
  expect(
    (await call('bruno', 'POST', '/push/test', { endpoint: PHONE })).status,
  ).toBe(409);
  await call('bruno', 'POST', '/push/remove', { endpoint: PHONE });
  expect(await devices()).toBe(1);
  await activate('bruno');
  expect(await devices()).toBe(1);
  expect((await stateOf('anna')).prefs).toBeNull();

  vi.spyOn(console, 'error').mockImplementationOnce(() => undefined);
  answer(500);
  expect(
    (await call('bruno', 'POST', '/push/test', { endpoint: PHONE })).status,
  ).toBe(502);
  await call('bruno', 'POST', '/push/remove', { endpoint: PHONE });
  expect(await devices()).toBe(0);
});

it('ogni mattina scrive una volta sola, e riprova se non riesce', async () => {
  await activate('anna');
  const db = env.DB;
  await db.batch([
    db.prepare(
      "INSERT INTO accounts (id, name, kind) VALUES ('a', 'Conto', 'bank')",
    ),
    db.prepare("INSERT INTO categories (id, name) VALUES ('x', 'Prova')"),
    db.prepare(
      "INSERT INTO budgets (category_id, month, amount) VALUES ('x', '2027-01', 1000)",
    ),
    db.prepare(`INSERT INTO recurring (id, description, amount, account_id,
        frequency, next_date, anchor_day)
      VALUES ('r', 'Affitto', -50000, 'a', 'monthly', '2027-01-06', 6)`),
    db.prepare(`INSERT INTO transactions
        (id, date, description, amount, account_id, category_id, created_by)
      SELECT 't', '2027-01-03', 'Cena', -1500, 'a', 'x', id FROM members LIMIT 1`),
    // Le spese di un figlio non consumano i budget della famiglia.
    db.prepare(
      "INSERT INTO members (id, email, name, child) VALUES ('f', 'f', 'Ada', 1)",
    ),
    db.prepare(
      "INSERT INTO accounts (id, name, kind, owner_id) VALUES ('fa', 'Suo', 'cash', 'f')",
    ),
    db.prepare("INSERT INTO categories (id, name) VALUES ('y', 'Giochi')"),
    db.prepare(
      "INSERT INTO budgets (category_id, month, amount) VALUES ('y', '2027-01', 1000)",
    ),
    db.prepare(`INSERT INTO transactions
        (id, date, description, amount, account_id, category_id, created_by)
      VALUES ('t2', '2027-01-03', 'Gioco', -5000, 'fa', 'y', 'f')`),
  ]);
  const at = (time: string) =>
    notifyHour(db, () => readState(env), new Date(`${TODAY}T${time}:00Z`));
  // Le 8 in Italia: d'inverno sono le 7 UTC.
  const morning = () => at('07:00');

  const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
  answer(500);
  await morning();
  // Nei log non finisce l'indirizzo del dispositivo.
  expect(JSON.stringify(errors.mock.calls)).not.toContain('telefono');
  errors.mockRestore();

  let fetch = answer(201);
  await at('06:00');
  await at('08:00');
  expect(fetch).not.toHaveBeenCalled();
  await morning();
  expect(fetch).toHaveBeenCalledTimes(2);
  expect(
    await db
      .prepare("SELECT 1 FROM push_sent WHERE notice LIKE 'budget:y:%'")
      .first(),
  ).toBeNull();
  fetch = answer(201);
  await morning();
  expect(fetch).not.toHaveBeenCalled();

  await db.prepare('DELETE FROM push_sent').run();
  await db.prepare('UPDATE members SET blocked = 1').run();
  await morning();
  expect(fetch).not.toHaveBeenCalled();
  await db.prepare('UPDATE members SET blocked = 0').run();

  // Cash tolto dal telefono: il dispositivo si dimentica al primo rifiuto.
  fetch = answer(410);
  await morning();
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(await devices()).toBe(0);
});

it('salva il promemoria di una scadenza e lo toglie quando finisce', async () => {
  const db = env.DB;
  const reminder = () =>
    db
      .prepare("SELECT remind_days AS d FROM recurring WHERE id = 'r'")
      .first<number | null>('d');
  const put = (remindDays: number | null, id = 'r') =>
    call('anna', 'PUT', `/recurring/${id}/reminder`, { remindDays });
  expect((await put(7)).status).toBe(204);
  expect(await reminder()).toBe(7);
  expect((await put(5)).status).toBe(400);
  expect((await put(7, 'altra')).status).toBe(404);

  const skip = async () => {
    const dueDate = await db
      .prepare("SELECT next_date AS d FROM recurring WHERE id = 'r'")
      .first<string>('d');
    await call('anna', 'POST', '/recurring/r/skip', { dueDate });
  };
  await skip();
  expect(await reminder()).toBe(7);
  await db.prepare("UPDATE recurring SET last_date = '2027-02-10'").run();
  await skip();
  expect(await reminder()).toBeNull();
});
