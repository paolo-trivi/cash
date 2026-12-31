export class SessionExpired extends Error {
  constructor() {
    super('Accesso scaduto: entra di nuovo per vedere i dati aggiornati.');
  }
}

/** Vero se online c'è una versione dell'app diversa da quella aperta. */
export async function newVersion(): Promise<boolean> {
  const current = document
    .querySelector('script[type="module"][src]')
    ?.getAttribute('src');
  try {
    const response = await fetch('/', { redirect: 'manual' });
    if (!current || !response.ok) return false;
    return !(await response.text()).includes(current);
  } catch {
    return false;
  }
}

/** Tutte le chiamate passano di qui: l'identità la aggiunge Cloudflare Access. */
export async function api<T = void>(
  method: 'GET' | 'POST' | 'PUT' | 'DELETE',
  path: string,
  body?: unknown,
): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`/api${path}`, {
      method,
      // A sessione scaduta Access rimanda alla sua pagina di accesso.
      redirect: 'manual',
      ...(body === undefined
        ? {}
        : {
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body),
          }),
    });
  } catch {
    throw new Error('Connessione assente. Riprova.');
  }
  if (response.type === 'opaqueredirect' || response.status === 401)
    throw new SessionExpired();
  if (response.status === 204) return undefined as T;
  const data: unknown = await response.json().catch(() => undefined);
  if (!response.ok)
    throw new Error(
      (data as { error?: string } | undefined)?.error ??
        'Errore imprevisto. Riprova.',
    );
  return data as T;
}
