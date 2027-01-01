import { verifiedEmail } from './access';
import { createApp } from './app';
import { BANKS_CRON, runDaily, syncBanks } from './automation';
import type { Env } from './env';
import { receive } from './inbox';

const app = createApp(verifiedEmail);

export default {
  fetch: app.fetch,
  scheduled: async ({ cron }, env) => {
    if (cron === BANKS_CRON) await syncBanks(env);
    else await runDaily(env);
  },
  email: (message, env) => receive(message, env),
} satisfies ExportedHandler<Env>;
