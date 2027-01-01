-- Saldo disponibile e pagamenti che la banca non ha ancora registrato. Stanno
-- fuori dai movimenti e si riscrivono a ogni lettura, così non creano doppioni.
ALTER TABLE bank_login_accounts ADD COLUMN spendable INTEGER;
-- JSON: [{"date", "amount", "description"}].
ALTER TABLE bank_login_accounts ADD COLUMN pending TEXT NOT NULL DEFAULT '[]';
