-- FitTrack Telegram bot 2.1.0 — отметки «✅ Прийняв» из Telegram.
-- Бот записывает отметку сюда; FitTrack забирает её при следующем открытии
-- (GET /api/status, POST /api/sync) и сохраняет как обычный приём добавки.
-- Отметки старше 3 дней удаляет ежедневное обслуживание в Cron.

CREATE TABLE IF NOT EXISTS supplement_marks (
  user_id        TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  date           TEXT NOT NULL,      -- 'YYYY-MM-DD' в часовом поясе пользователя
  supplement_id  TEXT NOT NULL,
  slot           INTEGER NOT NULL,   -- номер времени приёма (0–3)
  taken_at       TEXT NOT NULL,
  PRIMARY KEY (user_id, date, supplement_id, slot)
) WITHOUT ROWID;
