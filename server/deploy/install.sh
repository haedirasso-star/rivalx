#!/usr/bin/env bash
# Installs or updates RivalX on a server that may already run other services (TOTV live streaming).
# Run by the "Deploy server" GitHub workflow; safe to run again for every update.
#   RX_SERVER_KEY  required  key the app uses to talk to the server
#   RX_DOMAIN      optional  default: rivalx.<ip-with-dashes>.sslip.io (free DNS + free HTTPS)
#   RX_ADMINS      optional  comma-separated referee user IDs
set -euo pipefail

APP_DIR=/opt/rivalx
SERVER_KEY="${RX_SERVER_KEY:?RX_SERVER_KEY is required}"
export DEBIAN_FRONTEND=noninteractive
log() { printf '\n== %s\n' "$*"; }

cd "$APP_DIR"

IP=$(curl -fsS4 --max-time 8 https://api.ipify.org 2>/dev/null || hostname -I | awk '{print $1}')
DOMAIN="${RX_DOMAIN:-rivalx.$(echo "$IP" | tr . -).sslip.io}"
log "Server $IP, domain $DOMAIN"

# 1) Docker
if ! command -v docker >/dev/null 2>&1; then
  log "Installing Docker"
  curl -fsSL https://get.docker.com | sh
fi
if ! docker compose version >/dev/null 2>&1; then
  apt-get update -qq && apt-get install -y -qq docker-compose-plugin
fi

# 2) Secrets: created once on the server and never sent anywhere
if [ ! -f .env ]; then
  log "Creating secrets in $APP_DIR/.env"
  gen() { openssl rand -hex 24; }
  {
    echo "DB_PASSWORD=$(gen)"
    echo "HTTP_KEY=$(gen)"
    echo "SESSION_KEY=$(gen)"
    echo "REFRESH_KEY=$(gen)"
    echo "CONSOLE_PASSWORD=$(gen)"
    echo "RIVALX_ADMINS="
    echo "RIVALX_TREASURERS="
    echo "RIVALX_OWNERS="
    echo "RIVALX_DISTRIBUTORS="
    echo "RIVALX_CONTENT="
    echo "RIVALX_SETUP_HASH="
    echo "RIVALX_OWNER_EMAIL="
    echo "RIVALX_DEV=1"
    echo "TURNSTILE_SECRET="
    echo "RESEND_API_KEY="
    echo "EMAIL_FROM="
  } > .env
fi
chmod 600 .env
# the key that signs every money movement and keys wallet PINs (made once, never changed)
grep -q '^RIVALX_LEDGER_KEY=.\+' .env || { sed -i '/^RIVALX_LEDGER_KEY=/d' .env; echo "RIVALX_LEDGER_KEY=$(openssl rand -hex 32)" >> .env; }
sed -i '/^SERVER_KEY=/d;/^DOMAIN=/d' .env
echo "SERVER_KEY=$SERVER_KEY" >> .env
echo "DOMAIN=$DOMAIN" >> .env
if [ -n "${RX_ADMINS:-}" ]; then
  sed -i '/^RIVALX_ADMINS=/d' .env
  echo "RIVALX_ADMINS=$RX_ADMINS" >> .env
fi

# 3) Start / update the containers
log "Starting RivalX containers"
docker compose -f deploy/docker-compose.vps.yml --project-directory "$APP_DIR" --env-file .env pull -q
docker compose -f deploy/docker-compose.vps.yml --project-directory "$APP_DIR" --env-file .env up -d --remove-orphans --force-recreate nakama postgres
for i in $(seq 1 60); do
  curl -fsS http://127.0.0.1:7350/healthcheck >/dev/null 2>&1 && break
  sleep 2
  if [ "$i" = 60 ]; then
    docker compose -f deploy/docker-compose.vps.yml --project-directory "$APP_DIR" logs --tail 80 nakama
    echo "Nakama did not become healthy" >&2
    exit 1
  fi
done
log "Nakama is healthy on 127.0.0.1:7350"

# 4) HTTPS in front of it, using whatever web server this machine already runs
if systemctl is-active --quiet caddy 2>/dev/null; then
  log "Using the existing Caddy"
  if ! grep -q "^$DOMAIN" /etc/caddy/Caddyfile; then
    printf '\n%s {\n\tencode gzip\n\treverse_proxy 127.0.0.1:7350\n}\n' "$DOMAIN" >> /etc/caddy/Caddyfile
  fi
  systemctl reload caddy
else
  if ! command -v nginx >/dev/null 2>&1; then
    log "Installing nginx"
    apt-get update -qq && apt-get install -y -qq nginx
  fi
  command -v certbot >/dev/null 2>&1 || { apt-get update -qq && apt-get install -y -qq certbot; }
  mkdir -p /var/www/rivalx-acme
  CONF=/etc/nginx/conf.d/rivalx.conf
  CERT=/etc/letsencrypt/live/$DOMAIN/fullchain.pem

  write_conf() {
    cat > "$CONF" <<EOF
# RivalX game server (managed by /opt/rivalx/deploy/install.sh)
map \$http_upgrade \$rivalx_conn_upgrade { default upgrade; '' close; }
server {
  listen 80;
  server_name $DOMAIN;
  location /.well-known/acme-challenge/ { root /var/www/rivalx-acme; }
  location / { $( [ -f "$CERT" ] && echo 'return 301 https://$host$request_uri;' || echo 'proxy_pass http://127.0.0.1:7350;' ) }
}
EOF
    if [ -f "$CERT" ]; then
      cat >> "$CONF" <<EOF
server {
  listen 443 ssl;
  server_name $DOMAIN;
  ssl_certificate $CERT;
  ssl_certificate_key /etc/letsencrypt/live/$DOMAIN/privkey.pem;
  client_max_body_size 256k;
  location / {
    proxy_pass http://127.0.0.1:7350;
    proxy_http_version 1.1;
    proxy_set_header Upgrade \$http_upgrade;
    proxy_set_header Connection \$rivalx_conn_upgrade;
    proxy_set_header Host \$host;
    proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto https;
    proxy_read_timeout 3600s;
    proxy_send_timeout 3600s;
  }
}
EOF
    fi
  }

  write_conf
  nginx -t
  systemctl reload nginx || systemctl restart nginx
  if [ ! -f "$CERT" ]; then
    log "Requesting a free HTTPS certificate for $DOMAIN"
    certbot certonly --webroot -w /var/www/rivalx-acme -d "$DOMAIN" \
      --non-interactive --agree-tos --register-unsafely-without-email \
      --deploy-hook "systemctl reload nginx"
    write_conf
    nginx -t
    systemctl reload nginx
  fi
fi

# 5) Check from the outside
sleep 2
if curl -fsS --max-time 10 "https://$DOMAIN/healthcheck" >/dev/null; then
  log "RivalX is live: https://$DOMAIN"
else
  echo "HTTPS check failed for https://$DOMAIN" >&2
  exit 1
fi
echo "RIVALX_DOMAIN=$DOMAIN"
