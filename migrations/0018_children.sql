-- I figli: persone senza accesso, con denaro che non è della famiglia. I loro
-- conti restano fuori dai totali e li gestiscono i genitori.
ALTER TABLE members ADD COLUMN child INTEGER NOT NULL DEFAULT 0
  CHECK (child IN (0, 1));
