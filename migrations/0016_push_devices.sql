-- Notifiche: i dispositivi che le hanno attivate, ognuno con le sue scelte.
CREATE TABLE push_devices (
  id TEXT PRIMARY KEY,
  member_id TEXT NOT NULL REFERENCES members (id) ON DELETE CASCADE,
  -- Indirizzo e chiavi che il browser dà a Cash per scrivere a quel dispositivo.
  endpoint TEXT NOT NULL UNIQUE,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  -- L'indirizzo di Cash, da aprire toccando la notifica.
  origin TEXT NOT NULL,
  due INTEGER NOT NULL CHECK (due IN (0, 1)),
  increase INTEGER NOT NULL CHECK (increase IN (0, 1)),
  budget INTEGER NOT NULL CHECK (budget IN (0, 1)),
  bank INTEGER NOT NULL CHECK (bank IN (0, 1)),
  -- 0: nelle notifiche non compaiono importi.
  amounts INTEGER NOT NULL CHECK (amounts IN (0, 1)),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
) STRICT;

-- Cosa è già stato detto a ogni dispositivo, per non ripeterlo.
CREATE TABLE push_sent (
  device_id TEXT NOT NULL REFERENCES push_devices (id) ON DELETE CASCADE,
  notice TEXT NOT NULL,
  sent_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (device_id, notice)
) STRICT;
