# RivalX local server for Windows. Double-click start-rivalx.bat (it runs this file).
# 1) starts the database and game server in Docker
# 2) opens a free public HTTPS address with Cloudflare Tunnel so your phone can connect from anywhere
$ErrorActionPreference = 'Stop'
Set-Location -Path $PSScriptRoot
$AppServerKey = 'rvx_688211901afc60456103ad4dea834506'   # must match the key built into the app

function Say($t, $c = 'Gray') { Write-Host $t -ForegroundColor $c }
function NewSecret { -join ((1..48) | ForEach-Object { '{0:x}' -f (Get-Random -Maximum 16) }) }
function DockerOk { docker info *> $null; return ($LASTEXITCODE -eq 0) }

Say ''
Say ' RivalX local server' 'White'
Say ''

# 1) Docker Desktop
if (-not (Get-Command docker -ErrorAction SilentlyContinue)) {
  Say ' Docker Desktop is not installed. Opening the download page...' 'Yellow'
  Start-Process 'https://www.docker.com/products/docker-desktop/'
  Read-Host ' Install it, open it once, then run start-rivalx.bat again. Press Enter to close'
  exit 1
}
$ErrorActionPreference = 'Continue'
if (-not (DockerOk)) {
  Say ' Starting Docker Desktop, please wait...' 'Yellow'
  $dd = Join-Path $Env:ProgramFiles 'Docker\Docker\Docker Desktop.exe'
  if (Test-Path $dd) { Start-Process $dd }
  for ($i = 0; $i -lt 60; $i++) { Start-Sleep 3; if (DockerOk) { break } }
  if (-not (DockerOk)) { Read-Host ' Docker did not start. Open Docker Desktop and try again. Press Enter'; exit 1 }
}

# 2) Secrets: created once, kept in .env next to this file
if (-not (Test-Path .env)) {
  @(
    "DB_PASSWORD=$(NewSecret)",
    "SERVER_KEY=$AppServerKey",
    "HTTP_KEY=$(NewSecret)",
    "SESSION_KEY=$(NewSecret)",
    "REFRESH_KEY=$(NewSecret)",
    "CONSOLE_PASSWORD=$(NewSecret)",
    "RIVALX_ADMINS=",
    "RIVALX_TREASURERS=",
    "RIVALX_OWNERS=",
    "RIVALX_DISTRIBUTORS=",
    "RIVALX_CONTENT=",
    "RIVALX_SETUP_HASH=",
    "RIVALX_OWNER_EMAIL=",
    "RIVALX_DEV=1",
    "TURNSTILE_SECRET=",
    "RESEND_API_KEY=",
    "EMAIL_FROM="
  ) | Set-Content -Encoding ascii .env
  Say ' Created .env with new secrets.' 'Green'
}

# 3) Database + game server
Say ' Starting database and game server...'
docker compose -f docker-compose.local.yml --env-file .env up -d --force-recreate nakama postgres
if ($LASTEXITCODE -ne 0) { Read-Host ' Docker compose failed. Press Enter'; exit 1 }
$ok = $false
for ($i = 0; $i -lt 60; $i++) {
  try { Invoke-WebRequest -UseBasicParsing 'http://127.0.0.1:7350/healthcheck' -TimeoutSec 2 | Out-Null; $ok = $true; break } catch { Start-Sleep 2 }
}
if (-not $ok) {
  docker compose -f docker-compose.local.yml logs --tail 60 nakama
  Read-Host ' The server did not start. Send a screenshot of this window. Press Enter'
  exit 1
}
Say ' Game server is running on http://127.0.0.1:7350' 'Green'

$lan = Get-NetIPAddress -AddressFamily IPv4 -ErrorAction SilentlyContinue |
  Where-Object { $_.IPAddress -match '^(192\.168\.|10\.|172\.(1[6-9]|2[0-9]|3[01])\.)' } |
  Select-Object -First 1 -ExpandProperty IPAddress
if ($lan) { Say " Same Wi-Fi address:  http://${lan}:7350" 'Cyan' }

# 4) Public HTTPS address (free Cloudflare quick tunnel; it changes every time you start)
if (-not (Get-Command cloudflared -ErrorAction SilentlyContinue)) {
  Say ' Installing Cloudflare Tunnel (cloudflared)...' 'Yellow'
  winget install --id Cloudflare.cloudflared -e --accept-source-agreements --accept-package-agreements | Out-Null
  $Env:Path = [Environment]::GetEnvironmentVariable('Path', 'Machine') + ';' + [Environment]::GetEnvironmentVariable('Path', 'User')
}
$url = $null
if (Get-Command cloudflared -ErrorAction SilentlyContinue) {
  $log = Join-Path $PSScriptRoot 'tunnel.log'
  Get-Process cloudflared -ErrorAction SilentlyContinue | Stop-Process -Force
  if (Test-Path $log) { Remove-Item $log -Force }
  Start-Process cloudflared -ArgumentList 'tunnel', '--no-autoupdate', '--url', 'http://127.0.0.1:7350' -RedirectStandardError $log -WindowStyle Hidden
  for ($i = 0; $i -lt 40 -and -not $url; $i++) {
    Start-Sleep 1
    if (Test-Path $log) {
      $m = Select-String -Path $log -Pattern 'https://[a-z0-9-]+\.trycloudflare\.com' | Select-Object -First 1
      if ($m) { $url = $m.Matches[0].Value }
    }
  }
}
if ($url) {
  Set-Content -Encoding ascii server-url.txt $url
  Set-Clipboard -Value $url
  Say ''
  Say " Public address (copied):  $url" 'Green'
  Say ' In the app: long-press the RIVALX logo on the first screen (or Me > Server) and paste it.' 'Gray'
} else {
  Say ' Could not open the public address. Phones on the same Wi-Fi can use the address above.' 'Yellow'
}

$console = (Select-String -Path .env -Pattern '^CONSOLE_PASSWORD=(.*)').Matches[0].Groups[1].Value
Say ''
Say " Admin console: http://127.0.0.1:7351   user: admin   password: $console" 'Gray'
Say ' To make yourself owner (all powers): put your email in .env after RIVALX_OWNERS=' 'Gray'
Say ' then run start-rivalx.bat again. Control panel: https://haedirasso-star.github.io/rivalx/ Test mode shows email codes in the app.' 'Gray'
Say ' Keep this computer on while testing. Stop everything with stop-rivalx.bat.' 'Gray'
Say ''
Read-Host ' Press Enter to close this window (the server keeps running)'
