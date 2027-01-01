export type Env = {
  DB: D1Database;
  ASSETS: Fetcher;
  /** Workers AI, per leggere gli scontrini. */
  AI?: { run(model: string, input: object): Promise<unknown> };
  /** Identifica la versione pubblicata, per provarla prima di usarla. */
  CF_VERSION_METADATA?: WorkerVersionMetadata;
  CF_ACCESS_TEAM_DOMAIN?: string;
  CF_ACCESS_AUD?: string;
  /** Per far entrare i familiari da Cash: una policy e un token che vale solo per quella. */
  ACCESS_ACCOUNT_ID?: string;
  ACCESS_POLICY_ID?: string;
  ACCESS_API_TOKEN?: string;
  /** Email, separate da virgole, di chi decide gli accessi. */
  ACCESS_ADMINS?: string;
  /** Applicazione registrata su Enable Banking e sua chiave privata PEM. */
  EB_APP_ID?: string;
  EB_PRIVATE_KEY?: string;
  /** Protegge le chiavi di Enable Banking salvate nel database. */
  EB_KEYS_SECRET?: string;
  /** Indirizzo riservato che riceve le ricevute PayPal inoltrate. */
  PAYPAL_INBOX?: string;
};
