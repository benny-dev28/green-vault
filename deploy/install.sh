#!/usr/bin/env bash
# Installs Green Vault on a fresh Ubuntu server with https, and prints its address and password.
# Run it again to update: settings and files are kept.
#   sudo bash deploy/install.sh                 uses a free address made from the server's IP
#   sudo SITE=vault.example.com bash deploy/install.sh   uses your own domain
set -euo pipefail
cd "$(dirname "$0")/.."
[ "$(id -u)" = 0 ] || { echo "Run this with sudo."; exit 1; }

if ! command -v docker >/dev/null; then
  curl -fsSL https://get.docker.com -o /tmp/get-docker.sh
  sh /tmp/get-docker.sh
fi

# Oracle's Ubuntu images block web traffic by default.
for port in 80 443; do
  iptables -C INPUT -p tcp --dport "$port" -j ACCEPT 2>/dev/null || iptables -I INPUT -p tcp --dport "$port" -j ACCEPT
done
if command -v netfilter-persistent >/dev/null; then netfilter-persistent save; fi

if [ -f .env ]; then
  SITE="$(sed -n 's|^APP_URL=https://||p' .env)"
else
  if [ -z "${SITE:-}" ]; then
    ip="$(curl -fsS4 https://api.ipify.org)"
    [[ "$ip" =~ ^[0-9.]+$ ]] || { echo "Couldn't find this server's address. Run again with SITE=your.domain"; exit 1; }
    SITE="${ip//./-}.sslip.io"
  fi
  password="$(head -c 32 /dev/urandom | base64 | tr -dc 'a-zA-Z0-9' | head -c 20)"
  umask 077
  cat > .env <<EOF
ADMIN_PASSWORD=$password
APP_URL=https://$SITE
APP_NAME=Green Vault
OWNER_NAME=${OWNER_NAME:-Owner}
TRUST_PROXY=true
EOF
fi
export SITE
docker compose -f deploy/compose.yaml up -d --build

echo
echo "Green Vault is at  https://$SITE"
echo "Password:          $(sed -n 's/^ADMIN_PASSWORD=//p' .env)"
echo "If it doesn't open, allow ports 80 and 443 in your cloud provider's network settings."
