-- Storico degli investimenti, acquisti e cedole.

-- Un valore al giorno. Con un prezzo, `amount` è il valore di mercato di quel
-- giorno; senza, è il saldo iniziale in vigore da quel giorno, a cui si sommano
-- i movimenti del conto.
CREATE TABLE account_values (
  account_id TEXT NOT NULL REFERENCES accounts (id) ON DELETE CASCADE,
  date TEXT NOT NULL,
  amount INTEGER NOT NULL,
  price REAL,
  -- quote: letto dalla Borsa; manual: scritto nel conto; past: ricostruito dopo.
  source TEXT NOT NULL CHECK (source IN ('quote', 'manual', 'past')),
  PRIMARY KEY (account_id, date)
) STRICT;

CREATE TABLE investment_purchases (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES accounts (id) ON DELETE CASCADE,
  -- NULL: data o quantità non note.
  date TEXT,
  nominal INTEGER CHECK (nominal > 0),
  amount INTEGER NOT NULL CHECK (amount > 0)
) STRICT;
CREATE INDEX investment_purchases_account ON investment_purchases (account_id);

-- Come si chiama il titolo nei movimenti, e le sue cedole lette dalla Borsa.
ALTER TABLE accounts ADD COLUMN income_match TEXT;
ALTER TABLE accounts ADD COLUMN coupon_rate REAL;
ALTER TABLE accounts ADD COLUMN coupon_months INTEGER;
ALTER TABLE accounts ADD COLUMN maturity TEXT;

-- I titoli quotati hanno il primo valore alla prossima lettura.
INSERT INTO account_values (account_id, date, amount, source)
  SELECT id, date('now'), opening_balance, 'manual' FROM accounts
  WHERE kind = 'investment' AND (isin IS NULL OR nominal IS NULL);
