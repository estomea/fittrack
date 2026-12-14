<#
  FitTrack Telegram bot 2.1.0 — настройка секретов и вебхука одной командой.

  Что делает:
    1. Спрашивает BOT_TOKEN (ввод скрыт) и проверяет его через Telegram (getMe).
    2. Генерирует случайный WEBHOOK_SECRET (32 байта).
    3. Сохраняет оба секрета в Cloudflare (npx wrangler secret put) — НЕ в файлы и НЕ в Git.
    4. Регистрирует вебхук https://<worker>/api/webhook/telegram с secret_token.
    5. Задаёт меню команд бота (/today, /stats, ...).

  Запуск (из папки worker, после `npx wrangler deploy`):
    powershell -ExecutionPolicy Bypass -File .\scripts\setup-webhook.ps1 -WorkerUrl https://fittrack-bot.<субдомен>.workers.dev

  Повторный запуск безопасен: секрет вебхука просто заменится новым.
#>
param(
  [Parameter(Mandatory = $true)]
  [string]$WorkerUrl
)

$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

function Fail([string]$Message) {
  Write-Host ""
  Write-Host "ОШИБКА: $Message" -ForegroundColor Red
  exit 1
}

function Invoke-Telegram([string]$Token, [string]$Method, $Payload) {
  $json = $Payload | ConvertTo-Json -Depth 6 -Compress
  $bytes = [System.Text.Encoding]::UTF8.GetBytes($json)
  return Invoke-RestMethod -Method Post -Uri "https://api.telegram.org/bot$Token/$Method" -ContentType 'application/json; charset=utf-8' -Body $bytes
}

# --- 0. Проверки -----------------------------------------------------------
$WorkerUrl = $WorkerUrl.Trim().TrimEnd('/')
if ($WorkerUrl -notmatch '^https://[A-Za-z0-9.-]+(:\d+)?$') {
  Fail "Адрес Worker должен выглядеть как https://fittrack-bot.<субдомен>.workers.dev (без пути в конце)."
}
$workerDir = Split-Path -Parent $PSScriptRoot
if (-not (Test-Path (Join-Path $workerDir 'wrangler.toml'))) { Fail "Не найден wrangler.toml рядом со скриптом." }
Push-Location $workerDir

try {
  Write-Host "Проверяю, что Worker отвечает: $WorkerUrl/api/health" -ForegroundColor Cyan
  try {
    $health = Invoke-RestMethod -Uri "$WorkerUrl/api/health" -TimeoutSec 20
  } catch {
    Fail "Worker не ответил. Сначала выполните 'npx wrangler deploy' и проверьте адрес."
  }
  if (-not $health.ok) { Fail "Worker отвечает, но база D1 недоступна. Примените миграции: npx wrangler d1 migrations apply fittrack-db --remote" }

  # --- 1. Токен бота -------------------------------------------------------
  $secure = Read-Host "Вставьте BOT_TOKEN от @BotFather (ввод не отображается)" -AsSecureString
  $ptr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
  try { $botToken = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr).Trim() }
  finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr) }
  if ($botToken -notmatch '^\d{5,15}:[A-Za-z0-9_-]{30,}$') { Fail "Это не похоже на токен бота (формат: 123456789:AA...)." }

  try { $me = Invoke-Telegram $botToken 'getMe' @{} } catch { Fail "Telegram не принял токен. Скопируйте его заново у @BotFather." }
  $username = $me.result.username
  Write-Host "Токен верный: бот @$username" -ForegroundColor Green
  $toml = Get-Content -Raw -Encoding UTF8 'wrangler.toml'
  if ($toml -notmatch "BOT_USERNAME\s*=\s*`"$username`"") {
    Write-Host "ВНИМАНИЕ: в wrangler.toml BOT_USERNAME не равен `"$username`". Исправьте и снова выполните npx wrangler deploy." -ForegroundColor Yellow
  }

  # --- 2. Секрет вебхука ---------------------------------------------------
  $rnd = New-Object byte[] 32
  [System.Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($rnd)
  $webhookSecret = [Convert]::ToBase64String($rnd).Replace('+', '-').Replace('/', '_').TrimEnd('=')

  # --- 3. Секреты в Cloudflare --------------------------------------------
  Write-Host "Сохраняю BOT_TOKEN и WEBHOOK_SECRET в Cloudflare..." -ForegroundColor Cyan
  $botToken | & npx.cmd wrangler secret put BOT_TOKEN
  if ($LASTEXITCODE -ne 0) { Fail "wrangler secret put BOT_TOKEN не удался. Выполните npx wrangler login и повторите." }
  $webhookSecret | & npx.cmd wrangler secret put WEBHOOK_SECRET
  if ($LASTEXITCODE -ne 0) { Fail "wrangler secret put WEBHOOK_SECRET не удался." }

  # --- 4. Вебхук -----------------------------------------------------------
  Write-Host "Регистрирую вебхук..." -ForegroundColor Cyan
  $res = Invoke-Telegram $botToken 'setWebhook' @{
    url                  = "$WorkerUrl/api/webhook/telegram"
    secret_token         = $webhookSecret
    allowed_updates      = @('message', 'callback_query')
    drop_pending_updates = $true
    max_connections      = 40
  }
  if (-not $res.ok) { Fail "setWebhook: $($res.description)" }

  # --- 5. Меню команд (тексты — на украинском) ----------------------------
  $commands = @(
    @{ command = 'today';       description = 'План на сьогодні та добавки' },
    @{ command = 'stats';       description = 'Статистика за тиждень і місяць' },
    @{ command = 'supplements'; description = 'Добавки на сьогодні' },
    @{ command = 'sleep';       description = 'Сон за 7 днів' },
    @{ command = 'settings';    description = 'Нагадування та часовий пояс' },
    @{ command = 'disconnect';  description = 'Відключити бота від FitTrack' },
    @{ command = 'start';       description = 'Статус підключення та довідка' }
  )
  $null = Invoke-Telegram $botToken 'setMyCommands' @{ commands = $commands }

  $info = Invoke-Telegram $botToken 'getWebhookInfo' @{}
  Write-Host ""
  Write-Host "Готово! Вебхук: $($info.result.url)" -ForegroundColor Green
  Write-Host "Ожидающих обновлений: $($info.result.pending_update_count)"
  if ($info.result.last_error_message) { Write-Host "Последняя ошибка Telegram: $($info.result.last_error_message)" -ForegroundColor Yellow }
  Write-Host "Проверка: откройте https://t.me/$username и отправьте /start"
}
finally {
  $botToken = $null
  $webhookSecret = $null
  Pop-Location
}
