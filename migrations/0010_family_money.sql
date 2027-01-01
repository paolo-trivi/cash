-- Riconosce con certezza il denaro che gira fra i conti della famiglia.

-- Intestatario e IBAN dati dalla banca: dicono di chi è l'altro conto.
ALTER TABLE bank_login_accounts ADD COLUMN holder TEXT;
ALTER TABLE bank_login_accounts ADD COLUMN iban TEXT;
-- Finora il nome mostrato era l'intestatario, quando la banca non ne dava altri.
UPDATE bank_login_accounts SET holder = name
  WHERE name = upper(name) AND name LIKE '% %'
    AND name NOT LIKE '%CONTO%' AND name NOT LIKE '%CARTA%';

-- 1: separato a mano da un trasferimento, non si unisce più da solo.
ALTER TABLE transactions ADD COLUMN apart INTEGER NOT NULL DEFAULT 0
  CHECK (apart IN (0, 1));
-- Per cercare l'altro lato senza rileggere tutti i movimenti.
CREATE INDEX transactions_open ON transactions (amount, date)
  WHERE transfer_id IS NULL;

-- Di chi è la ricevuta, dal destinatario dell'email.
ALTER TABLE paypal_receipts ADD COLUMN member_id TEXT
  REFERENCES members (id) ON DELETE SET NULL;
