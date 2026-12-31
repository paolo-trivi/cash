-- Importi in centesimi interi con segno: entrate positive, uscite negative.

CREATE TABLE members (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL COLLATE NOCASE UNIQUE,
  name TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
) STRICT;

CREATE TABLE accounts (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL COLLATE NOCASE UNIQUE,
  kind TEXT NOT NULL CHECK (kind IN ('bank', 'card', 'cash', 'savings')),
  bank TEXT CHECK (bank IN ('Fineco', 'Intesa Sanpaolo', 'Revolut')),
  -- NULL: conto comune della famiglia.
  owner_id TEXT REFERENCES members (id),
  opening_balance INTEGER NOT NULL DEFAULT 0,
  archived INTEGER NOT NULL DEFAULT 0 CHECK (archived IN (0, 1)),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
) STRICT;

CREATE TABLE categories (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL COLLATE NOCASE,
  parent_id TEXT REFERENCES categories (id),
  icon TEXT,
  excluded INTEGER NOT NULL DEFAULT 0 CHECK (excluded IN (0, 1))
) STRICT;
CREATE UNIQUE INDEX categories_name ON categories (ifnull(parent_id, ''), name);

CREATE TABLE category_rules (
  id TEXT PRIMARY KEY,
  match_text TEXT NOT NULL COLLATE NOCASE UNIQUE,
  category_id TEXT NOT NULL REFERENCES categories (id) ON DELETE CASCADE
) STRICT;

CREATE TABLE transactions (
  id TEXT PRIMARY KEY,
  date TEXT NOT NULL,
  time TEXT,
  description TEXT NOT NULL,
  amount INTEGER NOT NULL CHECK (amount <> 0),
  account_id TEXT NOT NULL REFERENCES accounts (id),
  category_id TEXT REFERENCES categories (id) ON DELETE SET NULL,
  notes TEXT NOT NULL DEFAULT '',
  excluded INTEGER NOT NULL DEFAULT 0 CHECK (excluded IN (0, 1)),
  -- Chi ha inserito il movimento e chi l'ha pagato.
  created_by TEXT NOT NULL REFERENCES members (id),
  paid_by TEXT REFERENCES members (id),
  -- Uguale sui due movimenti di un trasferimento fra conti.
  transfer_id TEXT,
  -- Identità della riga importata: impedisce i doppioni.
  import_key TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (account_id, import_key)
) STRICT;
CREATE INDEX transactions_date ON transactions (date);
CREATE INDEX transactions_category ON transactions (category_id);
CREATE INDEX transactions_transfer ON transactions (transfer_id)
  WHERE transfer_id IS NOT NULL;

CREATE TABLE recurring (
  id TEXT PRIMARY KEY,
  description TEXT NOT NULL,
  amount INTEGER NOT NULL CHECK (amount <> 0),
  account_id TEXT NOT NULL REFERENCES accounts (id),
  category_id TEXT REFERENCES categories (id) ON DELETE SET NULL,
  paid_by TEXT REFERENCES members (id),
  frequency TEXT NOT NULL CHECK (
    frequency IN (
      'weekly', 'monthly', 'bimonthly', 'quarterly', 'semiannual', 'yearly'
    )
  ),
  next_date TEXT NOT NULL,
  -- Il giorno scelto all'inizio: il 31 torna 31 dopo un mese più corto.
  anchor_day INTEGER NOT NULL CHECK (anchor_day BETWEEN 1 AND 31),
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  notes TEXT NOT NULL DEFAULT ''
) STRICT;

-- Un budget vale dal suo mese finché una riga successiva lo sostituisce.
CREATE TABLE budgets (
  category_id TEXT NOT NULL REFERENCES categories (id) ON DELETE CASCADE,
  month TEXT NOT NULL,
  amount INTEGER NOT NULL CHECK (amount >= 0),
  PRIMARY KEY (category_id, month)
) STRICT;

CREATE TABLE account_imports (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES accounts (id) ON DELETE CASCADE,
  date_from TEXT NOT NULL,
  date_to TEXT NOT NULL,
  file_name TEXT NOT NULL,
  added INTEGER NOT NULL,
  created_by TEXT NOT NULL REFERENCES members (id),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  CHECK (date_from <= date_to)
) STRICT;
