#!/usr/bin/env bash
# Run inside a reviewed checkout. This script does not pull, switch branches,
# install dependencies, print secrets or overwrite an existing .env.
set -euo pipefail
cd "$(dirname "$0")"
command -v node >/dev/null || { echo "Install Node.js 18.15+ first." >&2; exit 1; }
node scripts/setup.js
exec node server.js
