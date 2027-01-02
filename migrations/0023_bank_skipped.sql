-- Le righe che l'ultima lettura della banca non ha potuto importare, divise per
-- motivo. Solo conteggi, mai il contenuto: {"currency": 2, "shape": 1, "sign": 1}.
ALTER TABLE bank_login_accounts ADD COLUMN skipped TEXT NOT NULL DEFAULT '{}'
  CHECK (json_valid(skipped));
