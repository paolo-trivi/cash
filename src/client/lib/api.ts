import { lateMessage, timeoutFor } from './timeouts';

export class SessionExpired extends Error {
  constructor() {
    super('Accesso scaduto: entra di nuovo per vedere i dati aggiornati.');
  }
}

/** Un rifiuto di Cash, con il suo codice: chi lo riceve può reagire in modo diverso. */
export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

/** Interrompe una richiesta rimasta senza risposta, e sa dire se è stato lui. */
function deadline(ms: number) {
  const controller = new AbortController();
  let late = false;
  const timer = setTimeout(() => {
    late = true;
    controller.abort();
  }, ms);
  return {
    signal: controller.signal,
    late: () => late,
    done: () => clearTimeout(timer),
  };
}

/** Vero se online c'è una versione dell'app diversa da quella aperta. */
export async function newVersion(): Promise<boolean> {
  const current = document
    .querySelector('script[type="module"][src]')
    ?.getAttribute('src');
  const limit = deadline(10_000);
  try {
    const response = await fetch('/', {
      redirect: 'manual',
      signal: limit.signal,
    });
    if (!current || !response.ok) return false;
    return !(await response.text()).includes(current);
  } catch {
    return false;
  } finally {
    limit.done();
  }
}

/** Tutte le chiamate passano di qui: l'identità la aggiunge Cloudflare Access. */
export async function api<T = void>(
  method: 'GET' | 'POST' | 'PUT' | 'DELETE',
  path: string,
  body?: unknown,
): Promise<T> {
  // Senza un limite, una rete che non risponde lascia la finestra bloccata.
  const limit = deadline(timeoutFor(method, path));
  try {
    let response: Response;
    try {
      response = await fetch(`/api${path}`, {
        method,
        // A sessione scaduta Access rimanda alla sua pagina di accesso.
        redirect: 'manual',
        signal: limit.signal,
        ...(body === undefined
          ? {}
          : {
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify(body),
            }),
      });
    } catch {
      throw new Error(
        limit.late() ? lateMessage(method) : 'Connessione assente. Riprova.',
      );
    }
    if (response.type === 'opaqueredirect' || response.status === 401)
      throw new SessionExpired();
    if (response.status === 204) return undefined as T;
    // Il tempo può scadere anche mentre arriva il corpo della risposta.
    const data: unknown = await response.json().catch(() => undefined);
    if (limit.late()) throw new Error(lateMessage(method));
    if (!response.ok)
      throw new ApiError(
        (data as { error?: string } | undefined)?.error ??
          'Errore imprevisto. Riprova.',
        response.status,
      );
    // Una risposta vuota o tagliata non è un elenco vuoto: è un errore.
    if (data === undefined) throw new Error(lateMessage(method, true));
    return data as T;
  } finally {
    limit.done();
  }
}
