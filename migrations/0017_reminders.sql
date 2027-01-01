-- Promemoria: quanti giorni prima e a che ora, per ogni dispositivo.
ALTER TABLE push_devices ADD COLUMN due_days TEXT NOT NULL DEFAULT '[3]'
  CHECK (json_valid(due_days));
-- Ora italiana.
ALTER TABLE push_devices ADD COLUMN hour INTEGER NOT NULL DEFAULT 8
  CHECK (hour BETWEEN 0 AND 23);

-- Il promemoria di una singola scadenza: NULL segue le scelte del dispositivo
-- (nessuno, se non è attiva), -1 mai, altrimenti i giorni di anticipo.
ALTER TABLE recurring ADD COLUMN remind_days INTEGER
  CHECK (remind_days BETWEEN -1 AND 30);

-- Le scadenze già ricordate lo erano tre giorni prima: non si ripetono.
INSERT OR IGNORE INTO push_sent (device_id, notice, sent_at)
  SELECT device_id, notice || ':3', sent_at FROM push_sent
  WHERE notice LIKE 'due:%';
