-- Facoltativa: serve solo a mostrare l'età.
ALTER TABLE members ADD COLUMN birth_date TEXT;
-- I conti che la persona vede aprendo Cash, scritti come nel filtro: vuoto per
-- tutta la famiglia, «di:» e l'id per una persona.
ALTER TABLE members ADD COLUMN home TEXT NOT NULL DEFAULT '';
