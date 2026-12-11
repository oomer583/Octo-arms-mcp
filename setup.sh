#!/usr/bin/env bash
# One command, start to finish: clone (if needed), install, create .env with fresh
# secrets, optionally fill in a couple of things only you can know, run the tests as a
# sanity check, and start the server.
#
#   curl -fsSL https://raw.githubusercontent.com/oomer583/Octo-arms-mcp/main/setup.sh | bash
#
# or, if you already have the repo:
#   ./setup.sh
#
# Safe to re-run: never overwrites an existing .env, never overwrites an existing
# clone (pulls it instead). Only needs Node 18.15+ and git.
set -euo pipefail

REPO_URL="${OCTO_ARMS_REPO_URL:-https://github.com/oomer583/Octo-arms-mcp.git}"
DIR="${OCTO_ARMS_DIR:-$HOME/octo-arms-mcp}"

say() { printf '%s\n' "$1"; }
die() { printf 'Error: %s\n' "$1" >&2; exit 1; }

# 1. Node check ----------------------------------------------------------------
command -v node >/dev/null 2>&1 || die "Node.js is not installed. Get Node 18.15+ from https://nodejs.org and run this again."
NODE_VER=$(node -e "console.log(process.versions.node)")
NODE_MAJ=$(echo "$NODE_VER" | cut -d. -f1)
NODE_MIN=$(echo "$NODE_VER" | cut -d. -f2)
if [ "$NODE_MAJ" -lt 18 ] || { [ "$NODE_MAJ" -eq 18 ] && [ "$NODE_MIN" -lt 15 ]; }; then
  die "Node $NODE_VER found, but Octo-Arms needs 18.15 or newer. Install a newer Node and run this again."
fi

# 2. Get the code ----------------------------------------------------------------
if [ -f "./server.js" ] && [ -f "./package.json" ] && grep -q '"name": "octo-arms-mcp"' package.json 2>/dev/null; then
  DIR="$(pwd)"
  say "Already inside the Octo-Arms repo, using $DIR."
elif [ -d "$DIR/.git" ]; then
  say "Found an existing clone at $DIR, updating it."
  git -C "$DIR" pull --ff-only
else
  command -v git >/dev/null 2>&1 || die "git is not installed. Install it and run this again."
  say "Cloning Octo-Arms into $DIR ..."
  git clone --depth 1 "$REPO_URL" "$DIR"
fi
cd "$DIR"

# 3. Dependencies (zero required deps - this is just future-proofing) -----------
npm install --no-fund --no-audit >/dev/null 2>&1 || true

# 4. .env with two fresh random secrets (never touches an existing .env) --------
node scripts/setup.js --dir "$DIR"
ENV_FILE="$DIR/.env"

# 5. The few extras only you can know - safe to skip, just press Enter ----------
if [ -t 0 ] && [ -z "${OCTO_ARMS_NONINTERACTIVE:-}" ]; then
  set_if_given() {
    local key="$1" prompt="$2" val
    read -r -p "$prompt (Enter to skip): " val
    if [ -n "$val" ]; then
      if grep -q "^${key}=" "$ENV_FILE"; then
        sed -i.bak "s#^${key}=.*#${key}=${val}#" "$ENV_FILE" && rm -f "$ENV_FILE.bak"
      else
        printf '%s=%s\n' "$key" "$val" >> "$ENV_FILE"
      fi
    fi
  }
  say ""
  say "A few optional things - only matter for the specific arms that use them."
  say "Everything else already works with no further input."
  set_if_given OCTO_ARMS_WEBHOOK_URL         "webhook_send target URL"
  set_if_given OCTO_ARMS_WEBHOOK_TOKEN        "webhook_send bearer token"
  set_if_given OCTO_ARMS_PUBLIC_URL           "public URL this server is reachable at (for one-tap approval links)"
  say ""
  say "Push notifications for pending approvals - no n8n or extra process needed, Octo-Arms"
  say "sends these itself. Fill in whichever you use, skip the rest."
  set_if_given OCTO_ARMS_DISCORD_WEBHOOK_URL  "Discord webhook URL (Server Settings > Integrations > Webhooks)"
  set_if_given OCTO_ARMS_TELEGRAM_BOT_TOKEN   "Telegram bot token (from @BotFather)"
  set_if_given OCTO_ARMS_TELEGRAM_CHAT_ID     "Telegram chat id to notify"
  set_if_given OCTO_ARMS_VIDEO_SERVICE_URL    "video_watch service URL"
  set_if_given OCTO_ARMS_VIDEO_SERVICE_TOKEN  "video_watch service token"
  set_if_given OCTO_ARMS_LOG_DIRS             "log folders diagnose_log may read"
else
  say ""
  say "Running non-interactively, so skipping the optional extras (webhook, video service, log dirs)."
  say "Fill those into $ENV_FILE later if you want those specific arms."
fi

# 6. Test suite as a sanity check (quiet unless it fails) -----------------------
if ! npm test >/tmp/octo-arms-test.log 2>&1; then
  say ""
  say "Setup finished but the test suite failed - see /tmp/octo-arms-test.log"
  say "The server may still start fine; this is just a heads-up."
fi

# 7. Start it --------------------------------------------------------------------
SECRET=$(grep '^OCTO_ARMS_SECRET=' "$ENV_FILE" | cut -d= -f2-)
APPROVE=$(grep '^OCTO_ARMS_APPROVE_SECRET=' "$ENV_FILE" | cut -d= -f2-)
PORT=$(grep '^OCTO_ARMS_PORT=' "$ENV_FILE" | cut -d= -f2-); PORT="${PORT:-3333}"
HOST=$(grep '^OCTO_ARMS_HOST=' "$ENV_FILE" | cut -d= -f2-); HOST="${HOST:-127.0.0.1}"

say ""
say "=================================================================="
say "MCP address (what you give an MCP client):"
say "  http://${HOST}:${PORT}/mcp/${SECRET}"
say ""
say "Approving a pending action (feature_propose, toolbox_update, ...):"
say "  curl -X POST http://${HOST}:${PORT}/approve/${APPROVE} -d '{\"action\":\"list\"}'"
say "  curl -X POST http://${HOST}:${PORT}/approve/${APPROVE} -d '{\"action\":\"approve\",\"id\":\"<id>\"}'"
say ""
say "Both of those are passwords. Do not paste either of them, or the MCP address,"
say "into a chat, an issue, or a public log."
say ""
say "If this host is only reachable as 127.0.0.1, an MCP client that runs elsewhere"
say "(claude.ai, a hosted session) cannot reach it without a tunnel, or without this"
say "box having a public host/port - set OCTO_ARMS_HOST=0.0.0.0 in .env and open the"
say "port, and only do that on a box you trust, since the URL above is the only lock"
say "on the door."
say "=================================================================="
say ""
say "Starting Octo-Arms: node server.js"
exec node server.js
