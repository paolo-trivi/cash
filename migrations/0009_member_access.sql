-- Chi è stato tolto da Cash: la sua sessione di Access può durare ancora
-- settimane, quindi lo rifiuta anche il Worker.
ALTER TABLE members ADD COLUMN blocked INTEGER NOT NULL DEFAULT 0
  CHECK (blocked IN (0, 1));
