import { readFileSync, readdirSync } from 'node:fs';
import { exportJWK, generateKeyPair, SignJWT } from 'jose';
import { getPlatformProxy } from 'wrangler';
import type { Env } from '../worker/env';

export const ORIGIN = 'https://cash.example.com';
export const AUD = 'aud-di-prova';

/** D1 locale in memoria con le stesse migrazioni della produzione. */
export async function testEnv(teamDomain?: string) {
  const proxy = await getPlatformProxy<Env>({
    persist: false,
    remoteBindings: false,
    envFiles: [],
  });
  for (const file of readdirSync('migrations').sort()) {
    const statements = readFileSync(`migrations/${file}`, 'utf8')
      .replace(/^\s*--.*$/gm, '')
      .split(';')
      .filter((text) => text.trim());
    await proxy.env.DB.batch(
      statements.map((sql) => proxy.env.DB.prepare(sql)),
    );
  }
  const env: Env = {
    DB: proxy.env.DB,
    ASSETS: {
      fetch: async () => new Response('<!doctype html>app'),
    } as unknown as Fetcher,
    ...(teamDomain
      ? { CF_ACCESS_TEAM_DOMAIN: teamDomain, CF_ACCESS_AUD: AUD }
      : {}),
  };
  return { env, dispose: () => proxy.dispose() };
}

export async function signer(kid: string) {
  const { privateKey, publicKey } = await generateKeyPair('RS256', {
    extractable: true,
  });
  return {
    jwk: { ...(await exportJWK(publicKey)), kid, alg: 'RS256', use: 'sig' },
    sign: (
      claims: Record<string, unknown>,
      {
        iss,
        aud = AUD,
        exp = '5m',
      }: { iss: string; aud?: string; exp?: string | number | null },
    ) => {
      const token = new SignJWT(claims)
        .setProtectedHeader({ alg: 'RS256', kid })
        .setIssuer(iss)
        .setAudience(aud)
        .setIssuedAt();
      if (exp !== null) token.setExpirationTime(exp);
      return token.sign(privateKey);
    },
  };
}

/**
 * Fa accadere qualcosa un attimo prima della prossima scrittura in blocco, come
 * una seconda richiesta arrivata nel frattempo. Restituisce come tornare al
 * database vero.
 */
export function meanwhile(
  env: Env,
  action: () => Promise<unknown>,
  /** Solo dal blocco che contiene un'istruzione con questo testo. */
  text?: string,
) {
  const real = env.DB;
  let done = false;
  let armed = text === undefined;
  env.DB = new Proxy(real, {
    get(target, key) {
      const value: unknown = Reflect.get(target, key);
      if (typeof value !== 'function') return value;
      if (key === 'prepare')
        return (sql: string) => {
          if (text !== undefined && sql.includes(text)) armed = true;
          return target.prepare(sql);
        };
      if (key !== 'batch' || done) return value.bind(target) as unknown;
      return async (statements: D1PreparedStatement[]) => {
        if (!armed) return target.batch(statements);
        done = true;
        await action();
        return target.batch(statements);
      };
    },
  });
  return () => {
    env.DB = real;
  };
}

/**
 * Un guasto a metà lavoro: la prima istruzione che contiene `text` non si
 * riesce a preparare. Restituisce come tornare al database vero.
 */
export function breaking(env: Env, text: string) {
  const real = env.DB;
  let done = false;
  env.DB = new Proxy(real, {
    get(target, key) {
      const value: unknown = Reflect.get(target, key);
      if (typeof value !== 'function') return value;
      if (key !== 'prepare') return value.bind(target) as unknown;
      return (sql: string) => {
        if (!done && sql.includes(text)) {
          done = true;
          throw new Error('guasto');
        }
        return target.prepare(sql);
      };
    },
  });
  return () => {
    env.DB = real;
  };
}

/**
 * Fa aspettare una persona, come quando la si aggiunge in Famiglia con la sua
 * email: chi entra con un indirizzo che Cash non conosce viene respinto.
 */
export async function invite(db: D1Database, ...emails: string[]) {
  for (const email of emails) {
    const local = email.split('@')[0]!;
    await db
      .prepare(
        `INSERT INTO members (id, email, name) SELECT ?1, ?2, ?3
          WHERE NOT EXISTS (SELECT 1 FROM members WHERE email IN (?2, ?4))`,
      )
      .bind(
        crypto.randomUUID(),
        `senza-accesso:${email}`,
        local.charAt(0).toUpperCase() + local.slice(1),
        email,
      )
      .run();
  }
}
