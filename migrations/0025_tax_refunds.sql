-- Il 730 di ogni persona, con le spese che si recuperano a rate negli anni
-- dopo. Non si conservano il file, le foto né il codice fiscale.
CREATE TABLE tax_returns (
  id TEXT PRIMARY KEY,
  member_id TEXT NOT NULL REFERENCES members (id),
  -- L'anno del rimborso: quello dopo i redditi dichiarati.
  year INTEGER NOT NULL CHECK (year BETWEEN 2000 AND 2100),
  refund INTEGER CHECK (refund >= 0),
  created_by TEXT REFERENCES members (id),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (member_id, year)
) STRICT;
-- Una riga per spesa: `installment` è la rata compresa in quel 730.
CREATE TABLE tax_rates (
  id TEXT PRIMARY KEY,
  return_id TEXT NOT NULL REFERENCES tax_returns (id) ON DELETE CASCADE,
  position INTEGER NOT NULL,
  description TEXT NOT NULL,
  year INTEGER,
  spent INTEGER NOT NULL CHECK (spent > 0),
  percent INTEGER NOT NULL CHECK (percent BETWEEN 1 AND 110),
  installment INTEGER NOT NULL CHECK (installment >= 1),
  installments INTEGER NOT NULL CHECK (installments >= installment)
) STRICT;
CREATE INDEX tax_rates_return ON tax_rates (return_id);
