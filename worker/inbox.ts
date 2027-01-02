import PostalMime from 'postal-mime';
import { looksLikeReceipt, parsePaypalReceipt } from '../src/domain/paypal';
import { matchReceipts, romeDate } from './automation';
import type { Env } from './env';
import { updateRecurring } from './recurring';

const MAX_SIZE = 2_000_000;
const GMAIL = 'forwarding-noreply@google.com';
const CONFIRMATION =
  /https:\/\/mail(?:-settings)?\.google\.com\/mail\/[^\s"'<>]+/;

/**
 * L'esito DMARC scritto da Cloudflare, valido solo per il dominio del mittente
 * mostrato: un «pass» ottenuto da un altro dominio non basta.
 */
function authenticated(results: string, domain: string): boolean {
  // Fra virgolette o parentesi può esserci testo scelto da chi scrive.
  const plain = results.replace(/"[^"]*"|\([^()]*\)/g, '');
  if (!/^\s*mx\.cloudflare\.net\s*;/i.test(plain)) return false;
  const dmarc = /;\s*dmarc=pass\b([^;]*)/i.exec(plain);
  if (!dmarc) return false;
  const checked = /\bheader\.from=([^\s;]+)/i.exec(dmarc[1]!)?.[1];
  return !checked || checked.toLowerCase() === domain;
}

/**
 * Riceve le ricevute PayPal inoltrate dalla casella personale. Accetta solo
 * l'indirizzo riservato e i messaggi il cui mittente è autenticato (DMARC): la
 * prima intestazione Authentication-Results è quella scritta da Cloudflare.
 */
export async function receive(
  message: Pick<
    ForwardableEmailMessage,
    'to' | 'raw' | 'rawSize' | 'setReject'
  >,
  env: Env,
): Promise<void> {
  const inbox = env.PAYPAL_INBOX?.trim().toLowerCase();
  if (!inbox || message.to.toLowerCase() !== inbox)
    return message.setReject('Destinatario sconosciuto');
  if (message.rawSize > MAX_SIZE)
    return message.setReject('Messaggio troppo grande');

  const email = await PostalMime.parse(message.raw);
  const results = email.headers.find(
    (header) => header.key === 'authentication-results',
  )?.value;
  const from = email.from?.address?.toLowerCase() ?? '';
  const authentic =
    // Con più mittenti non si sa quale sia stato verificato.
    email.headers.filter((header) => header.key === 'from').length === 1 &&
    authenticated(results ?? '', from.split('@').at(-1)!);
  if (!authentic) return message.setReject('Mittente non autenticato');

  const body = email.html ?? email.text ?? '';
  if (from === GMAIL) {
    const link = CONFIRMATION.exec(email.text ?? body)?.[0];
    if (link)
      await env.DB.prepare(
        `INSERT INTO settings (key, value) VALUES ('forwarding_confirmation', ?)
          ON CONFLICT DO UPDATE SET value = excluded.value`,
      )
        .bind(link.replace(/&amp;/g, '&'))
        .run();
    return;
  }
  if (!/@(?:[a-z0-9-]+\.)*paypal\.(?:it|com)$/.test(from)) return;

  // L'inoltro funziona: la conferma non serve più.
  const statements = [
    env.DB.prepare(
      "DELETE FROM settings WHERE key = 'forwarding_confirmation'",
    ),
  ];
  const receipt = parsePaypalReceipt(body);
  if (receipt)
    statements.push(
      env.DB.prepare(
        `INSERT INTO paypal_receipts (id, date, merchant, amount, notes, member_id)
          VALUES (?, ?, ?, ?, ?, (SELECT id FROM members
            WHERE email IN (SELECT value FROM json_each(?)) LIMIT 1))
          ON CONFLICT DO NOTHING`,
      ).bind(
        receipt.id,
        receipt.date,
        receipt.merchant,
        receipt.amount,
        receipt.notes,
        // L'inoltro lascia scritto a chi era arrivata.
        JSON.stringify((email.to ?? []).flatMap((item) => item.address ?? [])),
      ),
    );
  // Sembra una ricevuta ma non si legge: si segna solo quando, mai il testo.
  else if (looksLikeReceipt(body))
    statements.push(
      env.DB.prepare(
        `INSERT INTO settings (key, value)
          VALUES ('receipt_unread_at', datetime('now'))
          ON CONFLICT DO UPDATE SET value = excluded.value`,
      ),
    );
  await env.DB.batch(statements);
  if (receipt && (await matchReceipts(env.DB)))
    await updateRecurring(env.DB, romeDate());
}
