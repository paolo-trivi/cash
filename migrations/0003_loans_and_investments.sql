-- Mutui e investimenti come tipi di conto. Si sostituisce solo la colonna:
-- ricreare la tabella farebbe scattare le chiavi esterne che la indicano.
ALTER TABLE accounts ADD COLUMN new_kind TEXT NOT NULL DEFAULT 'bank'
  CHECK (new_kind IN ('bank', 'card', 'cash', 'savings', 'investment', 'loan'));
UPDATE accounts SET new_kind = kind;
ALTER TABLE accounts DROP COLUMN kind;
ALTER TABLE accounts RENAME COLUMN new_kind TO kind;
