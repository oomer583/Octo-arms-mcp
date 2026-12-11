#!/usr/bin/env bash
# One command for the ONE person who has Cloudflare access. Does everything:
# installs wrangler, authenticates with an API token (asked for once, see step
# 1 - NOT the browser login: this script captures command output to parse it,
# and wrangler's browser login breaks the moment its output isn't a real
# terminal), creates the KV namespace and writes its id into wrangler.jsonc
# itself (you never see or paste an id), generates a random invite code and
# sets it as a secret, deploys, then uses that invite code itself to provision
# ONE ready-to-use demo instance and prints its mcpUrl - that is the one URL
# you hand to a judge. Nothing for them to run, no code to paste, no id
# anywhere.
#
#   cd cloudflare && ./deploy.sh
#
# Safe to re-run: skips KV creation if wrangler.jsonc already has a real id,
# reuses CLOUDFLARE_API_TOKEN if it's already set in your shell.
set -euo pipefail
cd "$(dirname "$0")"

say() { printf '%s\n' "$1"; }
die() { printf 'Error: %s\n' "$1" >&2; exit 1; }

command -v node >/dev/null 2>&1 || die "Node.js is not installed. Get it from https://nodejs.org."

say "Installing wrangler ..."
npm install --no-fund --no-audit >/dev/null 2>&1

WRANGLER="npx --yes wrangler"

# 1. Auth: an API token, not the browser login --------------------------------------------------
# wrangler's browser (OAuth) login only works when its own output goes straight
# to a real terminal. This script needs to read that output back (to pull the
# KV id and the deployed URL out of it automatically, so you never paste one),
# which means it isn't a real terminal from wrangler's point of view - the
# browser login fails there with "necessary to set a CLOUDFLARE_API_TOKEN". So:
# a token, asked for once, used for this run only (never written to disk by
# this script).
if [ -z "${CLOUDFLARE_API_TOKEN:-}" ]; then
  say ""
  say "Need a Cloudflare API token (one-time, not saved anywhere by this script)."
  say "Create one at: https://dash.cloudflare.com/profile/api-tokens"
  say "  -> Create Token -> template \"Edit Cloudflare Workers\" -> Continue to summary -> Create Token"
  say "  (if deploy fails on a permission it's missing, Cloudflare will name the exact permission -"
  say "   come back here, add it to the token, and re-run this script)"
  read -r -s -p "Paste the token here (input hidden): " CLOUDFLARE_API_TOKEN
  echo
  [ -n "$CLOUDFLARE_API_TOKEN" ] || die "No token entered."
  export CLOUDFLARE_API_TOKEN
fi
$WRANGLER whoami >/tmp/octo-arms-whoami.log 2>&1 || { cat /tmp/octo-arms-whoami.log; die "That token didn't work - see the output above. Check it was copied in full and has not expired."; }

# 2. KV namespace: create it and write the id into wrangler.jsonc ourselves ------------------------
CONFIG="wrangler.jsonc"
if grep -q 'REPLACE_WITH_YOUR_KV_NAMESPACE_ID' "$CONFIG"; then
  say ""
  say "Creating the KV namespace (routing table: secret -> tenant) ..."
  OUT=$($WRANGLER kv namespace create TOKENS 2>&1) || { say "$OUT"; die "KV namespace creation failed - see the output above."; }
  say "$OUT"
  KV_ID=$(printf '%s' "$OUT" | grep -oE '"id"[[:space:]]*:[[:space:]]*"[0-9a-f]+"' | grep -oE '[0-9a-f]{20,}' | head -1 || true)
  if [ -z "$KV_ID" ]; then
    KV_ID=$(printf '%s' "$OUT" | grep -oE '[0-9a-f]{32}' | head -1 || true)
  fi
  [ -n "$KV_ID" ] || die "Could not read the namespace id from wrangler's output above. Open wrangler.jsonc, replace REPLACE_WITH_YOUR_KV_NAMESPACE_ID with the id shown above yourself, and run this script again."
  sed -i.bak "s/REPLACE_WITH_YOUR_KV_NAMESPACE_ID/${KV_ID}/" "$CONFIG" && rm -f "${CONFIG}.bak"
  say "Wrote KV namespace id into $CONFIG."
else
  say "KV namespace already configured in $CONFIG, skipping."
fi

# 3. Invite code: generate one ourselves, set it as a secret ---------------------------------------
INVITE_CODE=$(node -e "console.log(require('crypto').randomBytes(8).toString('hex'))")
say ""
say "Setting invite code secret ..."
printf '%s' "$INVITE_CODE" | $WRANGLER secret put INVITE_CODES >/tmp/octo-arms-secret.log 2>&1 \
  || { cat /tmp/octo-arms-secret.log; die "Setting the secret failed - see the output above."; }

# 4. Deploy -----------------------------------------------------------------------------------------
say ""
say "Deploying ..."
DEPLOY_OUT=$($WRANGLER deploy 2>&1) || { say "$DEPLOY_OUT"; die "Deploy failed - see the output above."; }
say "$DEPLOY_OUT"
WORKER_URL=$(printf '%s' "$DEPLOY_OUT" | grep -oE 'https://[a-zA-Z0-9.-]+\.workers\.dev' | head -1 || true)
[ -n "$WORKER_URL" ] || die "Deployed, but could not find your worker's URL in the output above - copy it from there yourself and provision manually: curl -X POST <url>/provision -d '{\"inviteCode\":\"$INVITE_CODE\"}'"

# 5. Provision ONE ready demo instance with the code we just set, print only the result ------------
say ""
say "Creating one ready demo instance ..."
RESP=$(curl -s -X POST "$WORKER_URL/provision" -H 'Content-Type: application/json' -d "{\"inviteCode\":\"$INVITE_CODE\"}")
MCP_URL=$(node -e "try{console.log(JSON.parse(process.argv[1]).mcpUrl)}catch{process.exit(1)}" "$RESP" 2>/dev/null || true)
APPROVE_URL=$(node -e "try{console.log(JSON.parse(process.argv[1]).approveUrl)}catch{process.exit(1)}" "$RESP" 2>/dev/null || true)

say ""
say "=================================================================="
if [ -n "$MCP_URL" ]; then
  say "DEMO URL - give this to a judge, nothing else needed on their end:"
  say "  $MCP_URL"
  say ""
  say "APPROVE URL - yours only, never give this to anyone or to an AI:"
  say "  $APPROVE_URL"
else
  say "Deployed, but provisioning the demo instance did not return the expected"
  say "reply. Raw response:"
  say "  $RESP"
  say "Try once more by hand:"
  say "  curl -X POST $WORKER_URL/provision -d '{\"inviteCode\":\"$INVITE_CODE\"}'"
fi
say "=================================================================="
say ""
say "Worker address: $WORKER_URL"
say "Your invite code (for provisioning more instances yourself later): $INVITE_CODE"
say "To provision another instance, generate a NEW code and set it the same way"
say "(this one is single-use and is now spent on the demo instance above)."
