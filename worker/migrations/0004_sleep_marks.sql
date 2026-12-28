-- FitTrack bot 2.4.0 — сон, записанный в Telegram.
-- Одна ночь на дату пробуждения. FitTrack забирает записи при следующем открытии
-- (GET /api/status, POST /api/sync) и сохраняет как обычный сон.
-- Записи старше 30 дней удаляет ежедневное обслуживание в Cron.

CREATE TABLE IF NOT EXISTS sleep_marks (
  user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  date        TEXT NOT NULL,      -- 'YYYY-MM-DD' утра, в часовом поясе пользователя
  bedtime     TEXT NOT NULL,      -- 'HH:MM'
  wake_time   TEXT NOT NULL,      -- 'HH:MM'
  quality     INTEGER,            -- 1–5 или NULL
  updated_at  TEXT NOT NULL,
  PRIMARY KEY (user_id, date)
) WITHOUT ROWID;
