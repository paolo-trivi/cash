-- Quali campi compila ogni banca: solo nomi e conteggi, mai il contenuto.
CREATE TABLE bank_fields (
  bank_account_id TEXT NOT NULL
    REFERENCES bank_login_accounts (id) ON DELETE CASCADE,
  -- account, balances, transactions oppure history.
  part TEXT NOT NULL,
  field TEXT NOT NULL,
  -- In quante voci è compilato, e con quanti valori diversi. La riga con il
  -- campo vuoto dice quante voci sono state lette.
  filled INTEGER NOT NULL,
  variants INTEGER NOT NULL,
  read_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (bank_account_id, part, field)
) STRICT;
