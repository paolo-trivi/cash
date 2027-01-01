import { verifiedEmail } from './access';
import { readState } from './api';
import { createApp } from './app';
import { romeDate, runDaily } from './automation';
import type { Env } from './env';
import { receive } from './inbox';
import { NOTIFY_CRON, notifyAll } from './notifications';

const app = createApp(verifiedEmail);

export default {
  fetch: app.fetch,
  scheduled: async ({ cron }, env) =>
    cron === NOTIFY_CRON
      ? notifyAll(env.DB, await readState(env), romeDate())
      : runDaily(env),
  email: (message, env) => receive(message, env),
} satisfies ExportedHandler<Env>;
