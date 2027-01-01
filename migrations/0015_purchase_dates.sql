-- La data vera degli acquisti, scritta nel testo della banca.

-- Il giorno in cui la banca ha registrato il movimento. NULL per chi c'era
-- prima: la prossima lettura lo copia da «date» e poi corregge «date».
ALTER TABLE transactions ADD COLUMN bank_date TEXT;

-- Uno storico letto dietro a un estratto può aver perso gli acquisti fatti poco
-- prima del suo inizio e registrati dopo: così si può recuperare di nuovo.
UPDATE bank_login_accounts SET history_from = NULL, history_added = 0
  WHERE history_from < (
    SELECT min(i.date_from) FROM account_imports i
      WHERE i.account_id = bank_login_accounts.account_id
        AND i.file_name NOT IN ('Open banking', 'Storico della banca'));
