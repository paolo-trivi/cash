-- Ogni categoria principale è di spesa o di entrate, e le sottocategorie la
-- seguono. In una categoria di spesa un accredito è un rimborso: riduce la spesa.
ALTER TABLE categories ADD COLUMN income INTEGER NOT NULL DEFAULT 0
  CHECK (income IN (0, 1));

-- «Entrate», e le categorie principali che finora hanno avuto solo accrediti.
-- Quelle con entrate e uscite insieme restano di spesa: si cambiano in Categorie.
UPDATE categories SET income = 1
  WHERE parent_id IS NULL AND (id = 'entrate' OR (
    SELECT min(t.amount) FROM transactions t
      JOIN categories g ON g.id = t.category_id
      WHERE (g.id = categories.id OR g.parent_id = categories.id)
        AND t.transfer_id IS NULL AND t.excluded = 0) > 0);
