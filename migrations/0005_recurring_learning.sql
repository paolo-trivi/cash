-- Scadenze abbinate da sole agli addebiti veri, e proposte dai movimenti.

-- Nomi da cercare nei movimenti, separati da virgole; NULL: si registra a mano.
ALTER TABLE recurring ADD COLUMN match_text TEXT;
-- Bollette: l'importo è la media dei pagamenti dell'ultimo anno.
ALTER TABLE recurring ADD COLUMN variable INTEGER NOT NULL DEFAULT 0
  CHECK (variable IN (0, 1));
-- Ultima rata: dopo, la scadenza si sospende da sola.
ALTER TABLE recurring ADD COLUMN last_date TEXT;

ALTER TABLE transactions ADD COLUMN recurring_id TEXT
  REFERENCES recurring (id) ON DELETE SET NULL;
CREATE INDEX transactions_recurring ON transactions (recurring_id, date)
  WHERE recurring_id IS NOT NULL;

CREATE TABLE recurring_suggestions (
  -- Il nome dell'esercente, sole lettere: una proposta scartata non torna.
  merchant TEXT PRIMARY KEY,
  description TEXT NOT NULL,
  amount INTEGER NOT NULL CHECK (amount < 0),
  account_id TEXT NOT NULL REFERENCES accounts (id) ON DELETE CASCADE,
  category_id TEXT REFERENCES categories (id) ON DELETE SET NULL,
  frequency TEXT NOT NULL,
  next_date TEXT NOT NULL,
  variable INTEGER NOT NULL DEFAULT 0 CHECK (variable IN (0, 1)),
  payments INTEGER NOT NULL,
  dismissed INTEGER NOT NULL DEFAULT 0 CHECK (dismissed IN (0, 1))
) STRICT;
