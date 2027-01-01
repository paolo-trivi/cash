-- Ordine scelto per conti e carte. A parità di posizione vale il nome, quindi
-- finché nessuno li riordina l'elenco resta alfabetico.
ALTER TABLE accounts ADD COLUMN position INTEGER NOT NULL DEFAULT 0;
