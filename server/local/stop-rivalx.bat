@echo off
cd /d "%~dp0"
taskkill /IM cloudflared.exe /F >nul 2>&1
docker compose -f docker-compose.local.yml --env-file .env down
echo RivalX stopped. Your data is kept.
pause
