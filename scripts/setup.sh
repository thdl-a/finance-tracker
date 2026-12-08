#!/usr/bin/env bash
# Set up Finance Tracker on macOS or Linux: check the tools, install, create settings, start.
# Usage: bash scripts/setup.sh [--demo] [--no-start] [--port 3000]
set -euo pipefail

DEMO=0
START=1
PORT=3000
while [ $# -gt 0 ]; do
  case "$1" in
    --demo) DEMO=1 ;;
    --no-start) START=0 ;;
    --port) PORT="${2:?--port needs a number}"; shift ;;
    -h | --help) sed -n '2,3p' "$0"; exit 0 ;;
    *) echo "Unknown option: $1 (try --help)" >&2; exit 2 ;;
  esac
  shift
done

step() { printf '\n==> %s\n' "$1"; }
fail() { printf '\nSETUP FAILED: %s\n' "$1" >&2; exit 1; }

cd "$(dirname "$0")/.."

step "Checking Node.js"
NEED="$(tr -d 'v[:space:]' < .nvmrc)"
command -v node >/dev/null 2>&1 || fail "Node.js is not installed. Install version $NEED from https://nodejs.org, then run this again."
command -v npm >/dev/null 2>&1 || fail "npm is missing. Reinstall Node.js from https://nodejs.org."
HAVE="$(node -p 'process.versions.node.split(".")[0]')"
[ "$HAVE" -ge "$NEED" ] || fail "Node.js $NEED or newer is needed; this machine has $(node -v)."
echo "Node $(node -v), npm $(npm -v)"

step "Checking port $PORT"
if ! node -e 'const s=require("net").createServer();s.once("error",()=>process.exit(1));s.listen(Number(process.argv[1]),"127.0.0.1",()=>s.close())' "$PORT"; then
  fail "Port $PORT is in use. If the app is already running, stop it first (Ctrl+C in its window), or pick another port with --port."
fi
echo "Port $PORT is free"

step "Installing dependencies"
npm ci || fail "npm ci failed. Check your internet connection or proxy, then see docs/it/troubleshooting.md."

step "Settings file"
if [ -f .env.local ]; then
  echo ".env.local already exists; leaving it as it is."
else
  cp .env.example .env.local
  echo "Created .env.local (every setting in it is optional)."
fi

if [ "$DEMO" -eq 1 ]; then
  step "Adding the fictional demo profile"
  npm run seed:demo
fi

step "Done"
if [ "$START" -eq 0 ]; then
  echo "Start the app with: npm run dev -- --port $PORT"
  exit 0
fi
echo "Opening on http://127.0.0.1:$PORT (Ctrl+C stops it)"
exec npm run dev -- --port "$PORT"
