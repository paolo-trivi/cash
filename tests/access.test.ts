import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import dev from '../worker/dev';
import type { Env } from '../worker/env';
import { verifiedEmail } from '../worker/access';
import { createApp } from '../worker/app';
import { AUD, invite, ORIGIN, signer, testEnv } from './helpers';

const app = createApp(verifiedEmail);
const TEAM = 'famiglia-prova.cloudflareaccess.com';
const ISSUER = `https://${TEAM}`;
let env: Env;
let dispose: () => Promise<void>;
let access: Awaited<ReturnType<typeof signer>>;
let attacker: Awaited<ReturnType<typeof signer>>;
const certs = vi.fn();

beforeAll(async () => {
  ({ env, dispose } = await testEnv(TEAM));
  access = await signer('k1');
  attacker = await signer('k1');
  vi.stubGlobal('fetch', async (url: string | URL) => {
    certs(String(url));
    return Response.json({ keys: [access.jwk] });
  });
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterAll(async () => {
  vi.unstubAllGlobals();
  await dispose();
});

const get = (path: string, headers: Record<string, string>, target = env) =>
  app.request(`${ORIGIN}${path}`, { headers }, target);
const assertion = (token: string) => ({ 'Cf-Access-Jwt-Assertion': token });
const claims = { email: 'Anna@Example.com' };

describe('Cloudflare Access', () => {
  it('accetta il token valido da intestazione o cookie e crea il membro una volta', async () => {
    const token = await access.sign(claims, { iss: ISSUER });
    const byHeader = await get('/api/bootstrap', assertion(token));
    expect(byHeader.status).toBe(200);
    const byCookie = await get('/api/bootstrap', {
      Cookie: `altro=1; CF_Authorization=${token}`,
    });
    const body = (await byCookie.json()) as {
      me: { email: string; name: string };
      members: unknown[];
    };
    expect(body.me).toMatchObject({ email: 'anna@example.com', name: 'Anna' });
    expect(body.members).toHaveLength(1);
    // Le chiavi pubbliche sono in cache: una sola richiesta.
    expect(certs.mock.calls).toEqual([[`${ISSUER}/cdn-cgi/access/certs`]]);
  });

  it.each(['/api/bootstrap', '/api/inesistente', '/', '/assets/app.js'])(
    'risponde 401 senza un token valido su %s',
    async (path) => {
      const past = Math.floor(Date.now() / 1000) - 60;
      const refused: Record<string, string>[] = [
        {},
        { 'Cf-Access-Authenticated-User-Email': 'anna@example.com' },
        assertion('non-un-token'),
        assertion(await attacker.sign(claims, { iss: ISSUER })),
        assertion(await access.sign(claims, { iss: ISSUER, aud: 'altra-app' })),
        assertion(
          await access.sign(claims, {
            iss: 'https://altro.cloudflareaccess.com',
          }),
        ),
        assertion(await access.sign(claims, { iss: ISSUER, exp: past })),
        assertion(await access.sign(claims, { iss: ISSUER, exp: null })),
        assertion(
          await access.sign({ common_name: 'servizio' }, { iss: ISSUER }),
        ),
        // Un'intestazione non valida non ripiega sul cookie.
        {
          ...assertion('falso'),
          Cookie: `CF_Authorization=${await access.sign(claims, { iss: ISSUER })}`,
        },
      ];
      for (const headers of refused)
        expect((await get(path, headers)).status).toBe(401);
    },
  );

  it('rifiuta un token senza firma', async () => {
    const part = (value: object) =>
      Buffer.from(JSON.stringify(value)).toString('base64url');
    const token = `${part({ alg: 'none' })}.${part({
      ...claims,
      iss: ISSUER,
      aud: AUD,
      exp: Math.floor(Date.now() / 1000) + 300,
    })}.`;
    expect((await get('/api/bootstrap', assertion(token))).status).toBe(401);
  });

  it('nega tutto se la configurazione manca', async () => {
    const token = await access.sign(claims, { iss: ISSUER });
    for (const missing of ['CF_ACCESS_AUD', 'CF_ACCESS_TEAM_DOMAIN'] as const)
      expect(
        (
          await get('/api/bootstrap', assertion(token), {
            ...env,
            [missing]: undefined,
          })
        ).status,
      ).toBe(401);
  });

  it('serve i file statici con le intestazioni di sicurezza', async () => {
    const token = await access.sign(claims, { iss: ISSUER });
    const response = await get('/movimenti', assertion(token));
    expect(await response.text()).toContain('app');
    expect(response.headers.get('Content-Security-Policy')).toContain(
      "script-src 'self'",
    );
  });

  it('rifiuta le modifiche che partono da un altro sito', async () => {
    const token = await access.sign(claims, { iss: ISSUER });
    const put = (headers: Record<string, string>) =>
      app.request(
        `${ORIGIN}/api/me`,
        {
          method: 'PUT',
          body: '{"name":"Anna"}',
          headers: { ...assertion(token), ...headers },
        },
        env,
      );
    const json = { 'Content-Type': 'application/json' };
    expect((await put(json)).status).toBe(403);
    expect(
      (await put({ ...json, Origin: 'https://male.example' })).status,
    ).toBe(403);
    expect(
      (await put({ 'Content-Type': 'text/plain', Origin: ORIGIN })).status,
    ).toBe(415);
    expect((await put({ ...json, Origin: ORIGIN })).status).toBe(204);
  });
});

describe('controllo di salute', () => {
  const service = () =>
    access.sign({ common_name: 'pubblicazione.access' }, { iss: ISSUER });
  const version = { id: 'v1', tag: '', timestamp: '' };

  it('risponde solo a un token di servizio e non rivela dati', async () => {
    const target = { ...env, CF_VERSION_METADATA: version };
    const ok = await get('/api/health', assertion(await service()), target);
    expect(ok.status).toBe(200);
    expect(await ok.json()).toEqual({ version: 'v1' });

    expect((await get('/api/health', {}, target)).status).toBe(401);
    const forged = await attacker.sign(
      { common_name: 'pubblicazione.access' },
      { iss: ISSUER },
    );
    expect((await get('/api/health', assertion(forged), target)).status).toBe(
      401,
    );
  });

  it('non apre altro al token di servizio', async () => {
    for (const path of ['/', '/api/bootstrap', '/api/health/altro'])
      expect((await get(path, assertion(await service()))).status).toBe(401);
  });

  it('segnala un database o una pagina che non rispondono', async () => {
    const headers = assertion(await service());
    const DB = {
      prepare: () => ({}),
      batch: async () => {
        throw new Error('no such column');
      },
    } as unknown as D1Database;
    const ASSETS = {
      fetch: async () => new Response('', { status: 404 }),
    } as unknown as Fetcher;
    for (const broken of [{ DB }, { ASSETS }])
      expect(
        (await get('/api/health', headers, { ...env, ...broken })).status,
      ).toBe(500);
  });
});

describe('bypass locale', () => {
  const bypass = () =>
    ({ ...env, DEV_BYPASS_ACCESS_EMAIL: 'dev@example.com' }) as Env;

  it('vale solo nell’ingresso di sviluppo e solo su localhost', async () => {
    const url = 'http://localhost:8787/api/bootstrap';
    await invite(env.DB, 'dev@example.com');
    expect((await dev.request(url, {}, bypass())).status).toBe(200);
    expect((await dev.request(url, {}, env)).status).toBe(401);
    expect(
      (await dev.request(`${ORIGIN}/api/bootstrap`, {}, bypass())).status,
    ).toBe(401);
    expect((await app.request(url, {}, bypass())).status).toBe(401);
  });

  it('non esiste nel Worker che viene pubblicato', () => {
    const out = mkdtempSync(join(tmpdir(), 'cash-'));
    try {
      execFileSync(
        'npx',
        ['wrangler', 'deploy', '--dry-run', '--outdir', out],
        {
          stdio: 'pipe',
          env: { ...process.env, WRANGLER_SEND_METRICS: 'false' },
        },
      );
      const bundle = readFileSync(join(out, 'index.js'), 'utf8');
      expect(bundle).toContain('Cf-Access-Jwt-Assertion');
      expect(bundle).not.toContain('DEV_BYPASS');
    } finally {
      rmSync(out, { recursive: true, force: true });
    }
  }, 60_000);
});
