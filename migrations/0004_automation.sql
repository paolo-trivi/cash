-- Collegamento alle banche, ricevute PayPal e quotazioni.

-- Identità del movimento per la banca: impedisce i doppioni fra una lettura e l'altra.
ALTER TABLE transactions ADD COLUMN bank_ref TEXT;
CREATE UNIQUE INDEX transactions_bank_ref ON transactions (account_id, bank_ref);

-- Titolo quotato e valore nominale in centesimi: il saldo segue la quotazione.
ALTER TABLE accounts ADD COLUMN isin TEXT;
ALTER TABLE accounts ADD COLUMN nominal INTEGER;
ALTER TABLE accounts ADD COLUMN quoted_at TEXT;

-- Autorizzazioni in corso: il codice di ritorno vale una volta sola.
CREATE TABLE bank_authorizations (
  state TEXT PRIMARY KEY,
  bank TEXT NOT NULL,
  account_id TEXT NOT NULL REFERENCES accounts (id) ON DELETE CASCADE,
  valid_until TEXT NOT NULL,
  created_by TEXT NOT NULL REFERENCES members (id),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
) STRICT;

CREATE TABLE bank_connections (
  id TEXT PRIMARY KEY,
  bank TEXT NOT NULL UNIQUE,
  session_id TEXT NOT NULL,
  valid_until TEXT NOT NULL,
  created_by TEXT NOT NULL REFERENCES members (id),
  last_sync_at TEXT,
  last_error TEXT
) STRICT;

CREATE TABLE bank_accounts (
  -- Resta uguale quando il consenso viene rinnovato.
  id TEXT PRIMARY KEY,
  connection_id TEXT NOT NULL REFERENCES bank_connections (id) ON DELETE CASCADE,
  -- Cambia a ogni consenso; NULL se l'ultimo consenso non comprende il conto.
  uid TEXT,
  name TEXT NOT NULL,
  kind TEXT NOT NULL,
  account_id TEXT UNIQUE REFERENCES accounts (id) ON DELETE SET NULL,
  synced_to TEXT,
  balance INTEGER,
  balance_date TEXT
) STRICT;

CREATE TABLE paypal_receipts (
  id TEXT PRIMARY KEY,
  date TEXT NOT NULL,
  merchant TEXT NOT NULL,
  amount INTEGER NOT NULL CHECK (amount > 0),
  notes TEXT NOT NULL DEFAULT '',
  transaction_id TEXT UNIQUE REFERENCES transactions (id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
) STRICT;

CREATE TABLE settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
) STRICT;
