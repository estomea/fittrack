-- FitTrack bot 2.2.0 — автоматичні резервні копії тренувань.
-- Одна копія на день (дата користувача), зберігаються останні 7 днів із записами.
-- data — стиснутий .json-експорт FitTrack у base64 (до 1 МБ).

CREATE TABLE IF NOT EXISTS cloud_backups (
  user_id   TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  date      TEXT NOT NULL,
  saved_at  TEXT NOT NULL,
  workouts  INTEGER NOT NULL DEFAULT 0,
  bytes     INTEGER NOT NULL,
  data      TEXT NOT NULL,
  PRIMARY KEY (user_id, date)
);
CREATE INDEX IF NOT EXISTS idx_cloud_backups_meta ON cloud_backups(user_id, date, saved_at, workouts, bytes);
