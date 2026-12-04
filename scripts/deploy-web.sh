#!/usr/bin/env bash
# Builds the website and puts it live at studywise.davidxie.dev, on the Oracle
# server next to studywise-server (which answers its /api/*).
#   bash scripts/deploy-web.sh
set -euo pipefail
cd "$(dirname "$0")/.."
HOST="${DEPLOY_HOST:-ubuntu@79.72.91.210}"

npm run web:build
rsync -az --delete out/web/ "$HOST:studywise-web/"
scp -q deploy/studywise-web.caddy "$HOST:studywise-web.caddy"
ssh "$HOST" 'set -e
  sudo mkdir -p /var/www/studywise-web
  sudo rsync -a --delete ~/studywise-web/ /var/www/studywise-web/
  sudo chown -R root:root /var/www/studywise-web
  sudo find /var/www/studywise-web -type d -exec chmod 755 {} + -o -type f -exec chmod 644 {} +
  # A site file that does not validate is put back, so it cannot break the other sites at the next reload.
  site=/etc/caddy/sites/studywise-web.caddy
  [ -f $site ] && sudo cp $site /tmp/studywise-web.caddy.prev || sudo rm -f /tmp/studywise-web.caddy.prev
  sudo install -m 644 ~/studywise-web.caddy $site
  if ! sudo caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile >/dev/null 2>/tmp/caddy-validate.log; then
    cat /tmp/caddy-validate.log
    if [ -f /tmp/studywise-web.caddy.prev ]; then sudo mv /tmp/studywise-web.caddy.prev $site; else sudo rm -f $site; fi
    exit 1
  fi
  sudo systemctl reload caddy'
echo "Live at https://studywise.davidxie.dev"
