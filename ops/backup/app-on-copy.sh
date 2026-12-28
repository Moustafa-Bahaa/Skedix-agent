#!/usr/bin/env bash
# Runs the app on a restored copy (see app-on-copy.mjs). Asks for the COPY's keys, and keeps them in memory only.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/../.."
command -v node >/dev/null || { echo "✗ محتاج Node.js: https://nodejs.org"; exit 1; }
node -e 'const [a,b]=process.versions.node.split(".").map(Number); process.exit(a>20||(a===20&&b>=9)?0:1)' || { echo "✗ Node قديم: $(node -v). محتاج 20.9 أو أحدث."; exit 1; }
[ -n "${COPY_URL:-}" ] || read -r -p "COPY project URL (https://xxxx.supabase.co) : " COPY_URL
while [ -z "${COPY_PUBLISHABLE_KEY:-}" ]; do read -r -s -p "COPY publishable key (sb_publishable_...) : " COPY_PUBLISHABLE_KEY; echo; [ -n "$COPY_PUBLISHABLE_KEY" ] || echo "وصل فاضي. الصقه تاني."; done
while [ -z "${COPY_SECRET_KEY:-}" ]; do read -r -s -p "COPY secret key (sb_secret_...) : " COPY_SECRET_KEY; echo; [ -n "$COPY_SECRET_KEY" ] || echo "وصل فاضي. الصقه تاني."; done
COPY_PUBLISHABLE_KEY="${COPY_PUBLISHABLE_KEY//[[:space:]]/}"; COPY_SECRET_KEY="${COPY_SECRET_KEY//[[:space:]]/}"
case "$COPY_PUBLISHABLE_KEY" in sb_secret_*) echo "✗ ده المفتاح السري. الأول لازم يكون publishable."; exit 1;; esac
export COPY_URL COPY_PUBLISHABLE_KEY COPY_SECRET_KEY
[ -d node_modules ] || { echo "بنزّل مكتبات المشروع..."; npm ci --no-audit --no-fund --loglevel=error; }
exec node ops/backup/app-on-copy.mjs
