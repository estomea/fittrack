// FitTrack Telegram bot 2.2.0 — Cloudflare Worker entry point.
//   fetch     → /api/* for the FitTrack PWA and /api/webhook/telegram for Telegram
//   scheduled → Cron Trigger: reminders and housekeeping
// Bindings (wrangler.toml): DB (D1). Secrets: BOT_TOKEN, WEBHOOK_SECRET.
// Vars: BOT_USERNAME, APP_URL, ALLOWED_ORIGINS, MAX_SENDS_PER_RUN.

import { handleApi } from './api.js';
import { handleTelegramWebhook } from './bot.js';
import { runCron } from './cron.js';

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    try {
      if (url.pathname === '/api/webhook/telegram') {
        if (request.method !== 'POST') return new Response('Method not allowed', { status: 405 });
        return await handleTelegramWebhook(request, env);
      }
      if (url.pathname.startsWith('/api/')) return await handleApi(request, env, url);
      if (url.pathname === '/') {
        return new Response('FitTrack Telegram bot API 2.2.0. Перевірка: /api/health', {
          headers: { 'Content-Type': 'text/plain; charset=utf-8', 'X-Content-Type-Options': 'nosniff' },
        });
      }
      return new Response('Not found', { status: 404 });
    } catch (err) {
      console.error('unhandled error:', err && err.message);
      return new Response(JSON.stringify({ error: 'internal_error' }), {
        status: 500,
        headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
      });
    }
  },

  async scheduled(controller, env, ctx) {
    ctx.waitUntil(runCron(env, Date.now()).catch((err) => console.error('cron error:', err && err.message)));
  },
};
