#!/bin/sh
# Starts Nakama on Render (or any container host that gives a DATABASE_URL and PORT).
set -e
NAKAMA="${NAKAMA_BIN:-/nakama/nakama}"
DATA="${NAKAMA_DATA:-/nakama/data}"
: "${DATABASE_URL:?Set DATABASE_URL to your Postgres connection string (e.g. from Neon)}"

# Neon adds channel_binding=require, which the server's driver does not need; drop it.
DB=$(printf '%s' "$DATABASE_URL" | sed -e 's/&channel_binding=[^&]*//' -e 's/?channel_binding=[^&]*&/?/' -e 's/?channel_binding=[^&]*$//')
# the server takes user:pass@host/db (no scheme); Render and Neon give postgres(ql)://...
DB=$(printf '%s' "$DB" | sed -e 's#^postgres://##' -e 's#^postgresql://##')

# A free Render server falls asleep after 15 minutes without a visit, and waking takes about a
# minute. It visits its own public address while it runs.
if [ -n "${RENDER_EXTERNAL_URL:-}" ] && command -v curl >/dev/null 2>&1; then
  ( while sleep 480; do curl -fsS -m 60 -o /dev/null "$RENDER_EXTERNAL_URL/healthcheck" || true; done ) &
fi

"$NAKAMA" migrate up --database.address "$DB"
exec "$NAKAMA" --config "$DATA/rivalx.yml" \
  --data_dir "$DATA" \
  --database.address "$DB" \
  --socket.port "${PORT:-7350}" \
  --runtime.js_min_count "${JS_MIN:-4}" \
  --runtime.js_max_count "${JS_MAX:-24}" \
  --socket.server_key "${SERVER_KEY:?SERVER_KEY missing}" \
  --runtime.http_key "${HTTP_KEY:?HTTP_KEY missing}" \
  --session.encryption_key "${SESSION_KEY:?SESSION_KEY missing}" \
  --session.refresh_encryption_key "${REFRESH_KEY:?REFRESH_KEY missing}" \
  --console.username admin \
  --console.password "${CONSOLE_PASSWORD:?CONSOLE_PASSWORD missing}" \
  --runtime.env "RIVALX_ADMINS=${RIVALX_ADMINS:-}" \
  --runtime.env "RIVALX_TREASURERS=${RIVALX_TREASURERS:-}" \
  --runtime.env "RIVALX_OWNERS=${RIVALX_OWNERS:-}" \
  --runtime.env "RIVALX_DISTRIBUTORS=${RIVALX_DISTRIBUTORS:-}" \
  --runtime.env "RIVALX_CONTENT=${RIVALX_CONTENT:-}" \
  --runtime.env "RIVALX_SETUP_HASH=${RIVALX_SETUP_HASH:-}" \
  --runtime.env "RIVALX_OWNER_EMAIL=${RIVALX_OWNER_EMAIL:-}" \
  --runtime.env "RIVALX_DEV=${RIVALX_DEV:-0}" \
  --runtime.env "RIVALX_LEDGER_KEY=${RIVALX_LEDGER_KEY:-}" \
  --runtime.env "TURNSTILE_SECRET=${TURNSTILE_SECRET:-}" \
  --runtime.env "ODDS_API_KEY=${ODDS_API_KEY:-}" \
  --runtime.env "PULSESCORE_KEY=${PULSESCORE_KEY:-}" \
  --runtime.env "PULSESCORE_MONTH=${PULSESCORE_MONTH:-}" \
  --runtime.env "RESEND_API_KEY=${RESEND_API_KEY:-}" \
  --runtime.env "EMAIL_FROM=${EMAIL_FROM:-}" \
  --runtime.env "FIREBASE_SERVICE_ACCOUNT=${FIREBASE_SERVICE_ACCOUNT:-}" \
  --runtime.env "R2_ACCOUNT_ID=${R2_ACCOUNT_ID:-}" \
  --runtime.env "R2_ACCESS_KEY_ID=${R2_ACCESS_KEY_ID:-}" \
  --runtime.env "R2_SECRET_ACCESS_KEY=${R2_SECRET_ACCESS_KEY:-}" \
  --runtime.env "R2_BUCKET=${R2_BUCKET:-}" \
  --runtime.env "R2_PUBLIC_URL=${R2_PUBLIC_URL:-}"
