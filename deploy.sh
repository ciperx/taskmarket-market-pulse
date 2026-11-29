#!/usr/bin/env bash
# One-command deploy for Taskmarket Market Pulse.
# Requires: node >= 18 on the host. Serves on $PORT (default 8099).
#   ./deploy.sh                    # run in foreground
#   PORT=3000 ./deploy.sh          # custom port
# For a public HTTPS URL: put Caddy/nginx in front, or use
#   cloudflared tunnel --url http://localhost:$PORT
set -euo pipefail
PORT="${PORT:-8099}"
cd "$(dirname "$0")"
[ -d node_modules ] || npm install --silent 2>/dev/null || true
echo "starting on :$PORT"
exec node server.js
