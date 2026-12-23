#!/usr/bin/env bash
# Build locally and deploy to the server. Usage: deploy/deploy.sh [user@host]
set -euo pipefail
HOST=${1:-sajjad@192.168.100.38}
ROOT=$(cd "$(dirname "$0")/.." && pwd)
(cd "$ROOT/web" && npm run build)
rsync -az --delete --exclude node_modules --exclude 'api/dist' --exclude '.DS_Store' "$ROOT/" "$HOST:/opt/callcenter/"
ssh "$HOST" 'set -e
  # Keep /opt/callcenter traversable by the asterisk service user.
  sudo chmod 755 /opt/callcenter
  # npm ci rewrites node_modules in place. Stop the API first so login is not served from a half-written tree.
  sudo systemctl stop callcenter-api
  if systemctl is-active --quiet callcenter-api; then
    echo "refuse: callcenter-api is still serving; not running npm ci" >&2
    exit 1
  fi
  cd /opt/callcenter/api && npm ci --no-audit --no-fund --loglevel=error && npm run build >/dev/null
  sudo bash -c "set -a; . /etc/callcenter/api.env; set +a; cd /opt/callcenter/api && npx prisma db push --skip-generate --accept-data-loss >/dev/null"
  sudo bash -c "mkdir -p /var/lib/asterisk/sounds/booking && cp -r /opt/callcenter/asterisk/sounds/booking/. /var/lib/asterisk/sounds/booking/ && chown -R asterisk:asterisk /var/lib/asterisk/sounds/booking"
  sudo systemctl start callcenter-api
  ok=0
  for i in $(seq 1 20); do
    sleep 2
    if curl -sk --max-time 10 https://127.0.0.1/api/health | grep -q "\"ok\":true"; then ok=1; break; fi
  done
  test "$ok" -eq 1
'
