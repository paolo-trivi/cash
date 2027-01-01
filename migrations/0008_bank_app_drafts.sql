-- L'app di Enable Banking in corso di registrazione con la procedura guidata.
-- Passa in bank_apps solo quando è attiva, così non tocca quella già in uso.
CREATE TABLE bank_app_drafts (
  member_id TEXT PRIMARY KEY REFERENCES members (id) ON DELETE CASCADE,
  -- NULL finché l'app non è registrata.
  app_id TEXT,
  public_key TEXT NOT NULL,
  private_key TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
) STRICT;
