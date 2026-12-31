export type Env = {
  DB: D1Database;
  ASSETS: Fetcher;
  CF_ACCESS_TEAM_DOMAIN?: string;
  CF_ACCESS_AUD?: string;
  /** Applicazione registrata su Enable Banking e sua chiave privata PEM. */
  EB_APP_ID?: string;
  EB_PRIVATE_KEY?: string;
  /** Indirizzo riservato che riceve le ricevute PayPal inoltrate. */
  PAYPAL_INBOX?: string;
};
