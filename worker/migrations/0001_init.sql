-- FitTrack Telegram bot 2.1.0 — початкова схема бази D1 (SQLite).
-- Застосування:  npx wrangler d1 migrations apply fittrack-db --local   (локально)
--                npx wrangler d1 migrations apply fittrack-db --remote  (продакшн)
-- Секрети пристроїв і одноразові токени зберігаються лише як SHA-256 хеші.

CREATE TABLE IF NOT EXISTS users (
  id                TEXT PRIMARY KEY,                     -- UUID v4
  secret_hash       TEXT NOT NULL,                        -- SHA-256(deviceSecret), hex
  telegram_chat_id  TEXT UNIQUE,                          -- NULL, поки Telegram не підключено
  telegram_name     TEXT,
  telegram_active   INTEGER NOT NULL DEFAULT 0,           -- 0 — бот заблоковано / не підключено
  timezone          TEXT NOT NULL DEFAULT 'Europe/Kyiv',  -- IANA
  settings_json     TEXT,                                 -- налаштування нагадувань
  created_at        TEXT NOT NULL,
  updated_at        TEXT NOT NULL,
  last_sync_at      TEXT
);

CREATE TABLE IF NOT EXISTS telegram_link_tokens (
  token_hash  TEXT PRIMARY KEY,                           -- SHA-256(linkToken), hex
  user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at  INTEGER NOT NULL                            -- мс від epoch (UTC)
);
CREATE INDEX IF NOT EXISTS idx_link_tokens_user ON telegram_link_tokens(user_id);

CREATE TABLE IF NOT EXISTS user_snapshots (
  user_id        TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  snapshot_json  TEXT NOT NULL,
  snapshot_date  TEXT,                                    -- 'YYYY-MM-DD' (дата на пристрої)
  updated_at     TEXT
);

CREATE TABLE IF NOT EXISTS notification_logs (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  notif_type  TEXT NOT NULL,                              -- workout | supplements | sleep | weekly
  local_date  TEXT NOT NULL,                              -- дата в часовому поясі користувача
  sent_at     TEXT NOT NULL
);
-- Гарантія: одне нагадування одного типу на день.
CREATE UNIQUE INDEX IF NOT EXISTS idx_notif_unique ON notification_logs(user_id, notif_type, local_date);

-- Коли кожне увімкнене нагадування має спрацювати наступного разу (UTC, мс).
-- Cron читає лише рядки, у яких настав час, — це тримає навантаження низьким при будь-якій кількості користувачів.
CREATE TABLE IF NOT EXISTS reminder_schedule (
  user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  notif_type  TEXT NOT NULL,
  due_at      INTEGER NOT NULL,
  PRIMARY KEY (user_id, notif_type)
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS idx_reminder_due ON reminder_schedule(due_at);
