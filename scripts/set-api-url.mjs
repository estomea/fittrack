// FitTrack — scripts/set-api-url.mjs
// Points the PWA at the deployed Telegram-bot Worker in ONE step:
//   1. public/js/config.js  → BOT_API_URL
//   2. public/index.html    → Content-Security-Policy connect-src (meta tag, used on GitHub Pages)
//   3. server.js            → the same CSP for `npm start`
//
// Usage (PowerShell, from the project folder):
//   npm run set-api-url -- https://fittrack-bot.<ваш-субдомен>.workers.dev
//   npm run set-api-url -- --clear          (switch the bot off again)

import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const BASE_CONNECT = "connect-src 'self' https://raw.githubusercontent.com";

function fail(msg) {
  console.error(`\n❌ ${msg}\n`);
  process.exit(1);
}

const arg = (process.argv[2] || '').trim();
if (!arg) fail('Укажите адрес Worker, например:\n   npm run set-api-url -- https://fittrack-bot.example.workers.dev');

let apiUrl = '';
let origin = '';
if (arg !== '--clear') {
  let u;
  try { u = new URL(arg); } catch { fail(`Это не похоже на адрес: ${arg}`); }
  const local = u.protocol === 'http:' && (u.hostname === 'localhost' || u.hostname === '127.0.0.1');
  if (u.protocol !== 'https:' && !local) fail('Адрес должен начинаться с https:// (http:// — только для localhost).');
  if (u.username || u.password || u.search || u.hash) fail('Адрес не должен содержать логин, пароль, ? или #.');
  origin = u.origin;
  apiUrl = `${u.origin}${u.pathname.replace(/\/+$/, '')}`;
}

function update(file, transform) {
  const full = path.join(ROOT, file);
  const before = fs.readFileSync(full, 'utf8');
  const after = transform(before);
  if (after === null) fail(`Не нашёл нужную строку в ${file} — файл изменён вручную?`);
  fs.writeFileSync(full, after);
  console.log(`✔ ${file}`);
}

const connect = origin ? `${BASE_CONNECT} ${origin}` : BASE_CONNECT;

update('public/js/config.js', (s) => {
  const re = /export const BOT_API_URL = '[^'\n]*';/;
  return re.test(s) ? s.replace(re, `export const BOT_API_URL = '${apiUrl}';`) : null;
});
update('public/index.html', (s) => {
  const re = /connect-src 'self' https:\/\/raw\.githubusercontent\.com[^;"]*;/;
  return re.test(s) ? s.replace(re, `${connect};`) : null;
});
update('server.js', (s) => {
  const re = /"connect-src 'self' https:\/\/raw\.githubusercontent\.com[^"]*"/;
  return re.test(s) ? s.replace(re, `"${connect}"`) : null;
});

console.log(apiUrl
  ? `\nГотово: FitTrack будет обращаться к ${apiUrl}\nПроверьте (npm test), затем отправьте изменения на GitHub (git add, git commit, git push).`
  : '\nГотово: адрес бота удалён, карточка Telegram покажет «бот ще не налаштований».');
