#!/usr/bin/env bash
# One command: install if needed, start the local server, open the game.
set -e
cd "$(dirname "$0")"
[ -s "$HOME/.nvm/nvm.sh" ] && . "$HOME/.nvm/nvm.sh" && nvm use 22 >/dev/null
node -e 'process.exit(process.versions.node.split(".")[0] >= 22 ? 0 : 1)' || { echo "Node 22 or newer is needed"; exit 1; }
[ -f .env ] || { echo "Copy .env.example to .env and add your SmartSpectra API key"; exit 1; }
[ -d node_modules ] || npm ci
url="http://127.0.0.1:${PORT:-4848}"
( sleep 2; command -v xdg-open >/dev/null && xdg-open "$url" || command -v open >/dev/null && open "$url" || echo "Open $url" ) >/dev/null 2>&1 &
exec npm start
