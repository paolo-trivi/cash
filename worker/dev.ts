import { verifiedEmail } from './access';
import { createApp } from './app';

// Ingresso usato solo da `npm run dev`. Il Worker pubblicato parte da index.ts
// e non contiene questo file, quindi il bypass non si può attivare in
// produzione nemmeno impostando la variabile.
const LOCAL_HOSTS = ['localhost', '127.0.0.1', '[::1]'];

export default createApp((request, env) => {
  const email = (env as Record<string, unknown>).DEV_BYPASS_ACCESS_EMAIL;
  return typeof email === 'string' &&
    email.includes('@') &&
    LOCAL_HOSTS.includes(new URL(request.url).hostname)
    ? Promise.resolve(email.trim().toLowerCase())
    : verifiedEmail(request, env);
});
