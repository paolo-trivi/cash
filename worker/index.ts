import { verifiedEmail } from './access';
import { readState } from './api';
import { createApp } from './app';
import { BANKS_CRON, romeDate, runDaily, syncBanks } from './automation';
import type { Env } from './env';
import { receive } from './inbox';
import { NOTIFY_CRON, notifyAll } from './notifications';

const app = createApp(verifiedEmail);

export default {
  fetch: app.fetch,
  scheduled: async ({ cron }, env) => {
    if (cron === NOTIFY_CRON)
      await notifyAll(env.DB, await readState(env), romeDate());
    else if (cron === BANKS_CRON) await syncBanks(env);
    else await runDaily(env);
  },
  email: (message, env) => receive(message, env),
} satisfies ExportedHandler<Env>;
