-- La parte di un movimento che non si ripete, in centesimi senza segno: resta
-- nel saldo ma non nei conteggi. NULL: non ancora deciso; 0: è una spesa normale.
ALTER TABLE transactions ADD COLUMN exceptional INTEGER
  CHECK (exceptional >= 0);
-- L'evento che unisce più movimenti eccezionali, per esempio un trasloco.
ALTER TABLE transactions ADD COLUMN event TEXT;
CREATE INDEX transactions_event ON transactions (event) WHERE event IS NOT NULL;
