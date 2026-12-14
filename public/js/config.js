// FitTrack — config.js
// Address of the FitTrack Telegram-bot API (Cloudflare Worker), without a trailing slash.
// Do not edit by hand: run  npm run set-api-url -- https://fittrack-bot.<ваш-субдомен>.workers.dev
// The script also adds this address to the Content-Security-Policy (connect-src).
// Empty = the Telegram card says the bot is not configured yet; the rest of the app works as before.

export const BOT_API_URL = 'https://fittrack-bot.fittrack-bot.workers.dev';
