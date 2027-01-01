-- Come si sono usati i soldi presi dal conto di un figlio: per lui, in prestito
-- o ripresi; «repaid» è la restituzione di un prestito. NULL: non ancora deciso.
ALTER TABLE transactions ADD COLUMN child_use TEXT
  CHECK (child_use IN ('own', 'loan', 'taken', 'repaid'));
CREATE INDEX transactions_child_use ON transactions (child_use)
  WHERE child_use IS NOT NULL;
-- Il conto di un figlio: 1 è intestato a lui, 0 sono soldi dei genitori messi
-- da parte. NULL: non indicato.
ALTER TABLE accounts ADD COLUMN in_child_name INTEGER
  CHECK (in_child_name IN (0, 1));
