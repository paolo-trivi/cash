import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { isVerifiedService } from './access';
import { api, readState } from './api';
import type { Env } from './env';

export type Identify = (
  request: Request,
  env: Env,
) => Promise<string | undefined>;

const SECURITY_HEADERS = {
  'Content-Security-Policy': [
    "default-src 'none'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    "font-src 'self'",
    "img-src 'self' data:",
    "connect-src 'self'",
    "manifest-src 'self'",
    "base-uri 'none'",
    "form-action 'none'",
    "frame-ancestors 'none'",
  ].join('; '),
  'Referrer-Policy': 'same-origin',
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Strict-Transport-Security': 'max-age=31536000',
};

export function createApp(identify: Identify) {
  const app = new Hono<{ Bindings: Env; Variables: { email: string } }>();

  app.use(async (c, next) => {
    await next();
    // Le risposte degli asset hanno intestazioni immutabili: se ne fa una copia.
    c.res = new Response(c.res.body, c.res);
    for (const [name, value] of Object.entries(SECURITY_HEADERS))
      c.res.headers.set(name, value);
  });

  // Per la pubblicazione automatica: accetta solo un token di servizio di
  // Access e dice se questa versione legge database e pagina, senza dati.
  app.get('/api/health', async (c, next) => {
    if (!(await isVerifiedService(c.req.raw, c.env))) return next();
    await readState(c.env);
    const page = await c.env.ASSETS.fetch(new URL('/', c.req.url));
    if (!page.ok) throw new Error(`Pagina iniziale: ${page.status}`);
    return c.json({ version: c.env.CF_VERSION_METADATA?.id ?? null }, 200, {
      'Cache-Control': 'no-store',
    });
  });

  // Prima di tutto il resto: nessun'altra rotta, statica o API, precede la verifica.
  app.use(async (c, next) => {
    const email = await identify(c.req.raw, c.env);
    if (!email)
      return c.json({ error: 'Accesso non autorizzato.' }, 401, {
        'Cache-Control': 'no-store',
      });
    c.set('email', email);
    return next();
  });

  app.route('/api', api);
  app.all('/api/*', (c) => c.json({ error: 'Risorsa inesistente.' }, 404));
  app.on(['GET', 'HEAD'], '*', (c) => c.env.ASSETS.fetch(c.req.raw));

  app.onError((cause, c) => {
    if (cause instanceof HTTPException)
      return c.json({ error: cause.message }, cause.status);
    const message = String(cause);
    if (message.includes('FOREIGN KEY constraint failed'))
      return c.json(
        {
          error:
            c.req.method === 'DELETE'
              ? 'È ancora in uso: ci sono movimenti, scadenze, 730 o sottocategorie collegati.'
              : 'Conto, categoria o persona non più esistente. Ricarica la pagina.',
        },
        409,
      );
    if (message.includes('UNIQUE constraint failed'))
      return c.json({ error: uniqueMessage(message) }, 409);
    console.error(cause);
    return c.json({ error: 'Errore imprevisto. Riprova.' }, 500);
  });

  return app;
}

/**
 * Che cosa c'è già, dal nome della colonna o dell'indice che SQLite scrive
 * nell'errore. Dire «nome» per un movimento doppio manda a cercare nel posto
 * sbagliato.
 */
export function uniqueMessage(message: string): string {
  if (/accounts\.name|categories_name/.test(message))
    return 'Esiste già una voce con questo nome.';
  if (message.includes('category_rules.match_text'))
    return 'Esiste già una regola con questo testo.';
  if (message.includes('members.email'))
    return 'Questa email è già di un’altra persona.';
  if (/transactions\.|transactions_bank_ref/.test(message))
    return 'Questo movimento c’è già nel conto.';
  return 'Questo dato è già stato salvato. Ricarica la pagina.';
}
