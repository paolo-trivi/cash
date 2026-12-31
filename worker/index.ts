import { verifiedEmail } from './access';
import { createApp } from './app';
import { runDaily } from './automation';
import type { Env } from './env';
import { receive } from './inbox';

const app = createApp(verifiedEmail);

export default {
  fetch: app.fetch,
  scheduled: (_controller, env) => runDaily(env),
  email: (message, env) => receive(message, env),
} satisfies ExportedHandler<Env>;
