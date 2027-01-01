import type { BankAppDetails } from '../src/domain/bank-app';
import { BankError } from './enable-banking';

/**
 * Il token nel comando che il pannello di Enable Banking mostra in fondo alla
 * pagina delle app, alla voce «command line interface».
 */
export const panelToken = (command: string): string | undefined =>
  /\b(eyJ[\w-]+\.[\w-]+\.[\w-]+)/.exec(command)?.[1];

/**
 * Registra un'app con la richiesta che il pannello stesso propone. Il token dà
 * accesso al profilo della persona per circa un'ora: si usa una volta e non si
 * salva né si scrive nei log.
 */
export async function registerApp(
  token: string,
  details: BankAppDetails,
  publicKey: string,
): Promise<string> {
  let response: Response;
  try {
    response = await fetch('https://enablebanking.com/api/applications', {
      method: 'POST',
      // Il token non deve seguire un rinvio verso un altro indirizzo.
      redirect: 'manual',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        name: details.name,
        certificate: publicKey,
        environment: 'PRODUCTION',
        redirect_urls: [details.redirectUrl],
        description: details.description,
        gdpr_email: details.email,
        privacy_url: details.privacyUrl,
        terms_url: details.termsUrl,
      }),
      signal: AbortSignal.timeout(30_000),
    });
  } catch {
    throw new BankError(
      'Enable Banking non risponde. Prima di riprovare controlla nel loro pannello se l’app «Cash» è già comparsa.',
    );
  }
  if (response.status === 401 || response.status === 403)
    throw new BankError(
      'Il testo copiato è scaduto: ricarica la pagina di Enable Banking e copialo di nuovo.',
    );
  const data = (await response.json().catch(() => undefined)) as
    { app_id?: unknown } | undefined;
  if (!response.ok || typeof data?.app_id !== 'string') {
    console.error('Registrazione su Enable Banking', response.status);
    throw new BankError(
      'Enable Banking non ha registrato l’app. Scegli «A mano» e compila il loro modulo.',
    );
  }
  return data.app_id;
}
