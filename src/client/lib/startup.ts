import { lateMessage, OFFLINE_MESSAGE } from './timeouts';

/** Dopo quanto l'apertura dice che sta caricando, e quando che è lenta. */
export const LOADING_MS = 3_000;
export const SLOW_MS = 10_000;

export interface StartupError {
  title: string;
  /** Cosa è successo e cosa fare, in parole semplici. */
  hint: string;
  /** Il testo del server, per chi deve capire il guasto. */
  detail?: string;
}

const TITLE = 'Cash non riesce a caricare i dati';

const AGAIN =
  'Qualcosa non ha funzionato. I dati salvati sono al loro posto: riprova tra un minuto.';

/**
 * Cosa dire quando l'app si apre ma i dati non arrivano. `status` è il codice
 * della risposta: manca se non è arrivata, ed è 401 se l'accesso è scaduto.
 */
export function startupError(message: string, status?: number): StartupError {
  if (status === 401)
    return {
      title: 'Devi entrare di nuovo',
      hint: 'L’accesso è scaduto: succede ogni tanto, per sicurezza. I dati salvati sono al loro posto.',
    };
  // Cash spiega già perché non fa entrare, e a chi chiedere.
  if (status === 403)
    return { title: 'Non puoi entrare in Cash', hint: message };
  if (status !== undefined)
    return {
      title: TITLE,
      hint:
        status >= 500
          ? 'Il problema è di Cash, non tuo. I dati salvati sono al loro posto: aspetta un minuto e riprova.'
          : AGAIN,
      detail: `Errore ${status}: ${message}`,
    };
  const hint = {
    [OFFLINE_MESSAGE]:
      'Sembra che manchi la connessione. Controlla il Wi-Fi o i dati mobili, poi riprova.',
    [lateMessage('GET')]:
      'La risposta non è arrivata in tempo. Controlla la connessione, oppure aspetta un minuto e riprova.',
    [lateMessage('GET', true)]:
      'I dati sono arrivati a metà: di solito è la rete debole. Riprova.',
  }[message];
  return hint
    ? { title: TITLE, hint }
    : { title: TITLE, hint: AGAIN, detail: message };
}
