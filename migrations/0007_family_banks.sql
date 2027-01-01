-- Più persone sulla stessa banca, più accessi per persona, più carte.

-- L'app di Enable Banking registrata da ciascuno, con la chiave cifrata. Le
-- condizioni d'uso ammettono solo i conti di chi l'ha registrata.
CREATE TABLE bank_apps (
  member_id TEXT PRIMARY KEY REFERENCES members (id) ON DELETE CASCADE,
  app_id TEXT NOT NULL,
  private_key TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
) STRICT;

-- Sostituisce bank_connections, che ammetteva un solo accesso per banca. Le
-- tabelle di prima restano, per poter tornare alla versione precedente.
CREATE TABLE bank_logins (
  id TEXT PRIMARY KEY,
  bank TEXT NOT NULL,
  member_id TEXT NOT NULL REFERENCES members (id),
  -- 1: l'app della persona; 0: quella nei segreti del Worker.
  own_app INTEGER NOT NULL DEFAULT 0 CHECK (own_app IN (0, 1)),
  session_id TEXT NOT NULL,
  valid_until TEXT NOT NULL,
  last_sync_at TEXT,
  last_error TEXT
) STRICT;
INSERT INTO bank_logins
  (id, bank, member_id, session_id, valid_until, last_sync_at, last_error)
  SELECT id, bank, created_by, session_id, valid_until, last_sync_at, last_error
    FROM bank_connections;

-- Sostituisce bank_accounts.
CREATE TABLE bank_login_accounts (
  -- Resta uguale a ogni consenso, anche se lo dà un cointestatario.
  id TEXT PRIMARY KEY,
  login_id TEXT NOT NULL REFERENCES bank_logins (id) ON DELETE CASCADE,
  -- Cambia a ogni consenso; NULL se l'ultimo consenso non comprende il conto.
  uid TEXT,
  name TEXT NOT NULL,
  kind TEXT NOT NULL,
  account_id TEXT UNIQUE REFERENCES accounts (id) ON DELETE SET NULL,
  synced_to TEXT,
  balance INTEGER,
  balance_date TEXT
) STRICT;
INSERT INTO bank_login_accounts
  (id, login_id, uid, name, kind, account_id, synced_to, balance, balance_date)
  SELECT id, connection_id, uid, name, kind, account_id, synced_to, balance,
      balance_date
    FROM bank_accounts;

-- Sostituisce bank_authorizations: il codice di ritorno vale una volta sola.
CREATE TABLE bank_requests (
  state TEXT PRIMARY KEY,
  bank TEXT NOT NULL,
  member_id TEXT NOT NULL REFERENCES members (id) ON DELETE CASCADE,
  own_app INTEGER NOT NULL CHECK (own_app IN (0, 1)),
  valid_until TEXT NOT NULL,
  -- Il conto da abbinare, per un accesso nuovo.
  account_id TEXT REFERENCES accounts (id) ON DELETE CASCADE,
  -- L'accesso da rinnovare.
  login_id TEXT REFERENCES bank_logins (id) ON DELETE CASCADE,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
) STRICT;

-- Le banche oltre alle tre ammesse dalla colonna bank.
ALTER TABLE accounts ADD COLUMN bank_name TEXT;
-- Il conto da cui la banca preleva il saldo della carta o la rata del mutuo.
ALTER TABLE accounts ADD COLUMN debit_account_id TEXT
  REFERENCES accounts (id) ON DELETE SET NULL;
-- Finora si riconosceva da solo, perché c'era un solo conto collegato.
UPDATE accounts SET debit_account_id = (
    SELECT b.account_id FROM bank_accounts b JOIN accounts a ON a.id = b.account_id
      WHERE a.kind = 'bank')
  WHERE kind IN ('card', 'loan') AND (
    SELECT count(*) FROM bank_accounts b JOIN accounts a ON a.id = b.account_id
      WHERE a.kind = 'bank') = 1;
