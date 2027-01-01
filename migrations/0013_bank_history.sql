-- Tutto lo storico che la banca conserva, letto una volta sola.

-- Subito dopo il consenso le banche danno tutto, più tardi spesso solo 90
-- giorni: fino a quando si può chiedere.
ALTER TABLE bank_logins ADD COLUMN history_until TEXT;
-- Il primo giorno letto. NULL: storico non ancora recuperato.
ALTER TABLE bank_login_accounts ADD COLUMN history_from TEXT;
ALTER TABLE bank_login_accounts ADD COLUMN history_added INTEGER NOT NULL DEFAULT 0;
-- Le pagine già lette e la chiave della prossima. Con pagine e senza chiave la
-- lettura è completa.
ALTER TABLE bank_login_accounts ADD COLUMN history_page INTEGER NOT NULL DEFAULT 0;
ALTER TABLE bank_login_accounts ADD COLUMN history_key TEXT;

-- Le pagine aspettano qui: diventano movimenti tutte insieme, così una lettura
-- interrotta non lascia uno storico a metà.
CREATE TABLE bank_history_pages (
  bank_account_id TEXT NOT NULL
    REFERENCES bank_login_accounts (id) ON DELETE CASCADE,
  page INTEGER NOT NULL,
  part INTEGER NOT NULL,
  rows TEXT NOT NULL,
  PRIMARY KEY (bank_account_id, page, part)
) STRICT;
