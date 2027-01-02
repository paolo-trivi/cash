-- Un giroconto probabile ma non certo: le due righe hanno lo stesso valore
-- finché una persona non lo conferma o lo rifiuta.
ALTER TABLE transactions ADD COLUMN transfer_hint TEXT;
CREATE INDEX transactions_hint ON transactions (transfer_hint)
  WHERE transfer_hint IS NOT NULL;
