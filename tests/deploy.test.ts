import { describe, expect, it } from 'vitest';
import { deployer, type Settings, type Tools } from '../scripts/deploy';

type Split = { version_id: string; percentage: number }[];
const ADD = 'ALTER TABLE t ADD COLUMN b TEXT;';

/** Un Cloudflare finto: tiene traccia del traffico e delle operazioni. */
function world(options: {
  newMigrations?: string[];
  healthy?: (version: string) => boolean;
  stranger?: () => Response;
  tokenRefused?: boolean;
  loses?: boolean;
  lostRows?: boolean;
  plainText?: boolean;
  latest?: boolean;
  crons?: string[];
  failRestore?: number;
}) {
  const steps: string[] = [];
  const printed: string[] = [];
  let deployments: { versions: Split }[] = [
    { versions: [{ version_id: 'vecchia', percentage: 100 }] },
    { versions: [{ version_id: 'antica', percentage: 100 }] },
  ];
  let applied = ['0001_a.sql'];
  let failures = options.failRestore ?? 0;
  const added = options.newMigrations ?? [];
  const settings: Settings = {
    worker: 'cash',
    origin: 'https://cash.example.com',
    databaseId: 'db',
    databaseName: 'cash',
    crons: ['15 5 * * *'],
    vars: [],
    migrations: [
      { name: '0001_a.sql', sql: 'CREATE TABLE t (id TEXT);' },
      ...added.map((sql, index) => ({ name: `000${index + 2}_n.sql`, sql })),
    ],
  };
  const secret = { name: 'CHIAVE', type: 'secret_text' };

  const answer = (method: string, path: string, body: unknown): unknown => {
    if (path.endsWith('/deployments')) {
      if (method === 'GET') return { deployments };
      const { versions } = body as { versions: Split };
      const text = versions
        .map(({ version_id, percentage }) => `${version_id}@${percentage}`)
        .join(' ');
      if (text === 'vecchia@100' && failures-- > 0) throw new Error('rete');
      steps.push(text);
      deployments = [{ versions }, ...deployments];
      return {};
    }
    if (path.includes('/versions/'))
      return {
        resources: {
          bindings: path.endsWith('nuova')
            ? options.loses
              ? []
              : [secret]
            : [
                secret,
                ...(options.plainText
                  ? [{ name: 'APERTA', type: 'plain_text', text: 'valore' }]
                  : []),
              ],
        },
      };
    if (path.endsWith('/schedules')) {
      if (method === 'GET')
        return {
          schedules: (options.crons ?? ['15 5 * * *']).map((cron) => ({
            cron,
          })),
        };
      steps.push('orari');
      return {};
    }
    if (path.endsWith('/bookmark')) return { bookmark: 'segnalibro' };
    const { sql } = body as { sql: string };
    const migrated = applied.length > 1;
    const results = sql.includes('FROM d1_migrations')
      ? applied.map((name) => ({ name }))
      : sql.includes('sqlite_master')
        ? [{ name: 't' }]
        : sql.includes('count(*)')
          ? [{ n: migrated && options.lostRows ? 1 : 2 }]
          : [];
    return [{ results }];
  };

  const tools: Tools = {
    serviceToken: { id: 'id', secret: 'segretissimo' },
    api: async <T>(method: string, path: string, body?: unknown) =>
      answer(method, path, body) as T,
    upload: async () => {
      steps.push('carica');
      return 'nuova';
    },
    migrate: async () => {
      steps.push('migra');
      applied = settings.migrations.map(({ name }) => name);
    },
    request: async (path, headers) => {
      if (path !== '/api/health')
        return (
          options.stranger?.() ??
          new Response(null, {
            status: 302,
            headers: { Location: 'https://casa.cloudflareaccess.com/login' },
          })
        );
      if (options.tokenRefused) return new Response('no', { status: 403 });
      const version =
        /cash="(.+)"/.exec(
          headers['Cloudflare-Workers-Version-Overrides'] ?? '',
        )?.[1] ??
        deployments[0]!.versions.find(({ percentage }) => percentage === 100)!
          .version_id;
      return options.healthy?.(version) === false
        ? new Response('{}', { status: 500 })
        : Response.json({ version });
    },
    isLatest: () => options.latest ?? true,
    log: (text) => printed.push(text),
    summary: (text) => printed.push(text),
    wait: async () => {},
  };
  return {
    steps,
    printed,
    run: deployer(settings, tools),
    online: () => deployments[0]!.versions,
  };
}
const online = (version: string) => [{ version_id: version, percentage: 100 }];

describe('pubblicazione', () => {
  it('prova la versione nuova a traffico zero, poi la usa', async () => {
    const { run, steps, online: now } = world({});
    await run.deploy(false);
    expect(steps).toEqual(['carica', 'vecchia@100 nuova@0', 'nuova@100']);
    expect(now()).toEqual(online('nuova'));
  });

  it('migra solo dopo il caricamento e con l’approvazione', async () => {
    const refused = world({ newMigrations: [ADD] });
    expect(await refused.run.plan()).toEqual({ proceed: true, approval: true });
    await expect(refused.run.deploy(false)).rejects.toThrow('approvate');
    expect(refused.steps).toEqual([]);

    const approved = world({ newMigrations: [ADD] });
    await approved.run.deploy(true);
    expect(approved.steps.slice(0, 2)).toEqual(['carica', 'migra']);
    expect(approved.printed.join('\n')).toContain('segnalibro');
    expect(approved.online()).toEqual(online('nuova'));
  });

  it('torna indietro se la prova fallisce, senza darle traffico', async () => {
    const {
      run,
      steps,
      online: now,
    } = world({
      healthy: (version) => version !== 'nuova',
    });
    await expect(run.deploy(false)).rejects.toThrow('controllo di salute');
    expect(steps).not.toContain('nuova@100');
    expect(now()).toEqual(online('vecchia'));
  });

  it('torna indietro se un estraneo può entrare, anche con intoppi di rete', async () => {
    let calls = 0;
    const { run, online: now } = world({
      failRestore: 3,
      // Le prime due richieste sono il controllo prima di cominciare.
      stranger: () => new Response('app', { status: ++calls > 2 ? 200 : 401 }),
    });
    await expect(run.deploy(false)).rejects.toThrow('non ha fatto l’accesso');
    expect(now()).toEqual(online('vecchia'));
  });

  it('avvisa a gran voce se nemmeno il ritorno riesce', async () => {
    const { run } = world({
      failRestore: 99,
      healthy: (version) => version !== 'nuova',
    });
    await expect(run.deploy(false)).rejects.toThrow('RITORNO NON RIUSCITO');
  });

  it.each([
    [{ tokenRefused: true }, 'token di servizio'],
    [{ plainText: true }, 'APERTA'],
    [{ stranger: () => new Response('app') }, 'non ha fatto l’accesso'],
  ])('non comincia nemmeno se manca una condizione: %o', async (o, text) => {
    const { run, steps, printed } = world({ newMigrations: [ADD], ...o });
    await expect(run.plan()).rejects.toThrow(text);
    await expect(run.deploy(true)).rejects.toThrow(text);
    expect(steps).toEqual([]);
    expect(printed.join()).not.toContain('valore');
  });

  it('non tocca il database se la versione perderebbe un segreto', async () => {
    const { run, steps } = world({ newMigrations: [ADD], loses: true });
    await expect(run.deploy(true)).rejects.toThrow('CHIAVE');
    expect(steps).toEqual(['carica']);
  });

  it('non pubblica il codice se una migrazione fa sparire righe', async () => {
    const lost = world({ newMigrations: [ADD], lostRows: true });
    await expect(lost.run.deploy(true)).rejects.toThrow('mancano righe in: t');
    expect(lost.steps).toEqual(['carica', 'migra']);
    expect(lost.online()).toEqual(online('vecchia'));

    const meant = world({
      newMigrations: ['-- irreversibile: doppioni\nDELETE FROM t;'],
      lostRows: true,
    });
    await meant.run.deploy(true);
    expect(meant.online()).toEqual(online('nuova'));
  });

  it('lascia il posto a un’esecuzione più recente', async () => {
    const { run, steps } = world({ latest: false });
    expect(await run.plan()).toEqual({ proceed: false, approval: false });
    await run.deploy(true);
    expect(steps).toEqual([]);
  });

  it('allinea gli orari automatici solo se sono cambiati', async () => {
    const { run, steps } = world({ crons: ['0 1 * * *'] });
    await run.deploy(false);
    expect(steps.at(-1)).toBe('orari');
  });

  it('non scrive mai il token nei log', async () => {
    const { run, printed } = world({ newMigrations: [ADD] });
    await run.plan();
    await run.deploy(true);
    expect(printed.join('\n')).not.toContain('segretissimo');
  });
});

describe('ritorno manuale', () => {
  it('usa la versione precedente o quella indicata', async () => {
    const previous = world({});
    await previous.run.rollback();
    expect(previous.online()).toEqual(online('antica'));
    const chosen = world({});
    await chosen.run.rollback('altra');
    expect(chosen.online()).toEqual(online('altra'));
    await expect(world({}).run.rollback('vecchia')).rejects.toThrow('già');
  });
});
