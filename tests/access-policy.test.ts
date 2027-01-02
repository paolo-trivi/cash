import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import type { AccessState, Bootstrap } from '../src/domain/model';
import { createApp } from '../worker/app';
import type { Env } from '../worker/env';
import { invite, ORIGIN, testEnv } from './helpers';

const ADMIN = 'anna@example.com';
const BRUNO = 'bruno@example.com';
const URL_POLICY =
  'https://api.cloudflare.com/client/v4/accounts/conto/access/policies/famiglia';

let env: Env;
let dispose: () => Promise<void>;
let include: object[];
let puts: Record<string, unknown>[];
let broken: boolean;
const app = createApp(async (request) => request.headers.get('X-Prova')!);

async function call<T = unknown>(
  method: string,
  path: string,
  body?: unknown,
  email = ADMIN,
) {
  const response = await app.request(
    `${ORIGIN}/api${path}`,
    {
      method,
      headers: {
        Origin: ORIGIN,
        'X-Prova': email,
        'Content-Type': 'application/json',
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
const status = async (
  method: string,
  path: string,
  body?: unknown,
  as = ADMIN,
) => (await call(method, path, body, as)).status;
const add = async (email: string | null, name = 'Bruno') =>
  (
    await call<{ id: string }>('POST', '/members', {
      name,
      email,
      accountIds: [],
    })
  ).body.id;
const access = async (as = ADMIN) =>
  (await call<AccessState>('GET', '/access', undefined, as)).body;
const grant = (id: string, email = BRUNO, as = ADMIN) =>
  status('PUT', `/members/${id}/access`, { email }, as);
const revoke = (id: string, email = BRUNO, as = ADMIN) =>
  status('POST', `/members/${id}/access/revoke`, { email }, as);
const nobody = { email: { email: 'nessuno@cash.example' } };

beforeAll(async () => {
  ({ env, dispose } = await testEnv());
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    expect(url).toBe(URL_POLICY);
    expect(new Headers(init.headers).get('Authorization')).toBe('Bearer token');
    if (broken) return new Response('{"success":false}', { status: 403 });
    if (init.method === 'PUT') {
      const body = JSON.parse(String(init.body)) as { include: object[] };
      puts.push(body);
      include = body.include;
    }
    return Response.json({
      success: true,
      result: {
        id: 'famiglia',
        reusable: true,
        app_count: 1,
        name: 'Cash: famiglia',
        decision: 'allow',
        session_duration: '24h',
        exclude: [],
        require: [],
        include,
      },
    });
  });
});
afterAll(async () => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  await dispose();
});
beforeEach(async () => {
  Object.assign(env, {
    ACCESS_ACCOUNT_ID: 'conto',
    ACCESS_POLICY_ID: 'famiglia',
    ACCESS_API_TOKEN: 'token',
    ACCESS_ADMINS: ` Anna@Example.com, altra@example.com`,
  });
  include = [nobody];
  puts = [];
  broken = false;
  await env.DB.prepare('DELETE FROM members').run();
});

describe('accessi decisi da Cash', () => {
  it('fa entrare una persona e la toglie subito, anche con la sessione aperta', async () => {
    const id = await add(BRUNO);
    expect((await access()).members).toEqual({ [id]: 'denied' });
    expect(await grant(id)).toBe(204);
    // Il resto della policy non cambia, e i campi di sola lettura non tornano.
    expect(puts).toEqual([
      {
        name: 'Cash: famiglia',
        decision: 'allow',
        session_duration: '24h',
        exclude: [],
        require: [],
        include: [{ email: { email: BRUNO } }],
      },
    ]);
    const first = await call<Bootstrap>('GET', '/bootstrap', undefined, BRUNO);
    expect(first.body.me.id).toBe(id);
    expect((await access()).members).toEqual({ [id]: 'allowed' });

    expect(await revoke(id)).toBe(204);
    expect(include).toEqual([nobody]);
    expect(await status('GET', '/bootstrap', undefined, BRUNO)).toBe(403);
    expect(await status('GET', '/access', undefined, BRUNO)).toBe(403);
    expect((await access()).members).toEqual({ [id]: 'denied' });

    expect(await grant(id)).toBe(204);
    expect(await status('GET', '/bootstrap', undefined, BRUNO)).toBe(200);
  });

  it('solo chi amministra decide, e non può chiudersi fuori', async () => {
    const id = await add('carla@example.com', 'Carla');
    const me = (await call<Bootstrap>('GET', '/bootstrap')).body.me.id;
    await invite(env.DB, BRUNO);
    await call('GET', '/bootstrap', undefined, BRUNO);
    expect(await access(BRUNO)).toEqual({
      ready: true,
      admin: false,
      members: {},
    });
    expect(await grant(id, 'carla@example.com', BRUNO)).toBe(403);
    expect(await revoke(id, 'carla@example.com', BRUNO)).toBe(403);
    expect(await revoke(me, ADMIN)).toBe(409);
    expect(await status('GET', '/bootstrap')).toBe(200);
    expect(puts).toEqual([]);
  });

  it('autorizza solo l’indirizzo mostrato nella conferma', async () => {
    const id = await add(BRUNO);
    expect(await grant(id, 'altro@example.com')).toBe(409);
    expect(puts).toEqual([]);
  });

  it('un’email cambiata o eliminata perde l’accesso', async () => {
    const id = await add(BRUNO);
    await grant(id);
    const edited = { name: 'Bruno', email: 'b@example.com', accountIds: [] };
    expect(await status('PUT', `/members/${id}`, edited, 'x@example.com')).toBe(
      403,
    );
    expect(await status('PUT', `/members/${id}`, edited)).toBe(204);
    expect(include).toEqual([nobody]);
    await grant(id, 'b@example.com');
    expect(await status('DELETE', `/members/${id}`)).toBe(204);
    expect(include).toEqual([nobody]);
  });

  it('se Cloudflare non risponde non autorizza, e togliere vale comunque', async () => {
    const id = await add(BRUNO);
    broken = true;
    expect(await grant(id)).toBe(502);
    broken = false;
    await grant(id);
    await call('GET', '/bootstrap', undefined, BRUNO);
    broken = true;
    expect(await revoke(id)).toBe(502);
    expect(await status('GET', '/bootstrap', undefined, BRUNO)).toBe(403);
    broken = false;
    expect(await revoke(id)).toBe(204);
    expect(include).toEqual([nobody]);
  });

  it('rifiuta una policy più larga di un elenco di indirizzi', async () => {
    const id = await add(BRUNO);
    include = [{ email_domain: { domain: 'example.com' } }];
    expect(await grant(id)).toBe(502);
    expect(puts).toEqual([]);
  });

  it('senza configurazione tutto resta manuale', async () => {
    delete env.ACCESS_API_TOKEN;
    const id = await add(BRUNO);
    expect(await access()).toEqual({ ready: false, admin: false, members: {} });
    expect(await grant(id)).toBe(409);
    expect(await status('DELETE', `/members/${id}`)).toBe(204);
  });
});

describe('chi può entrare', () => {
  const STRANGER = 'sconosciuto@example.com';
  const enter = (email: string) =>
    call<Bootstrap & { error?: string }>('GET', '/bootstrap', undefined, email);
  const emails = async () =>
    (
      await env.DB.prepare('SELECT email FROM members ORDER BY email').all<{
        email: string;
      }>()
    ).results.map((row) => row.email);

  beforeEach(() => {
    // Nessun amministratore: vale solo la regola di Cash.
    delete env.ACCESS_ADMINS;
  });

  it('chi supera Access ma non è atteso viene respinto, senza lasciare tracce', async () => {
    expect((await enter(ADMIN)).status).toBe(200);
    const refused = await enter(STRANGER);
    expect(refused.status).toBe(403);
    expect(refused.body.error).toContain(STRANGER);
    expect(refused.body.error).toContain('Famiglia');
    expect(await emails()).toEqual([ADMIN]);
    // Nemmeno le altre richieste passano.
    expect(await status('GET', '/transactions', undefined, STRANGER)).toBe(403);
  });

  it('il primo che entra è la prima persona, anche con figli e intestatari già scritti', async () => {
    await env.DB.prepare(
      `INSERT INTO members (id, email, name, child) VALUES
        ('figlio', 'senza-accesso:figlio', 'Leo', 1),
        ('nonna', 'senza-accesso:nonna@example.com', 'Nonna', 0)`,
    ).run();
    const first = await enter(BRUNO);
    expect(first.status).toBe(200);
    expect(first.body.me.name).toBe('Bruno');
    // Da qui in poi la porta è chiusa a chi non è atteso.
    expect((await enter(STRANGER)).status).toBe(403);
  });

  it('chi è stato aggiunto in Famiglia entra con quell’indirizzo, e prende quella voce', async () => {
    await enter(ADMIN);
    const id = await add(BRUNO, 'Bruno B.');
    const entered = await enter(BRUNO);
    expect(entered.status).toBe(200);
    expect(entered.body.me).toMatchObject({ id, name: 'Bruno B.' });
    expect(await emails()).toEqual([ADMIN, BRUNO]);
  });

  it('di due primi accessi insieme ne passa uno solo', async () => {
    const both = await Promise.all([enter(ADMIN), enter(BRUNO)]);
    expect(both.map((item) => item.status).sort()).toEqual([200, 403]);
    expect(await emails()).toHaveLength(1);
  });

  it('la stessa persona che entra due volte insieme resta una sola', async () => {
    const both = await Promise.all([enter(ADMIN), enter(ADMIN)]);
    expect(both.map((item) => item.status)).toEqual([200, 200]);
    expect(await emails()).toEqual([ADMIN]);
  });

  it('un indirizzo in ACCESS_ADMINS entra senza invito', async () => {
    await enter(ADMIN);
    env.ACCESS_ADMINS = `${ADMIN}, Altra@Example.com`;
    expect((await enter('altra@example.com')).status).toBe(200);
    expect((await enter(STRANGER)).status).toBe(403);
  });

  it('togliere l’accesso alla prima persona non riapre la porta', async () => {
    await enter(ADMIN);
    await env.DB.prepare('UPDATE members SET blocked = 1').run();
    expect((await enter(ADMIN)).status).toBe(403);
    expect((await enter(STRANGER)).status).toBe(403);
    expect(await emails()).toEqual([ADMIN]);
  });
});
