#!/usr/bin/env bash
set -euo pipefail

INVITE_LINK="${1:-}"
PEER_NAME="${2:-}"

if [ -z "$INVITE_LINK" ]; then
  echo "Usage: connect.sh <agentmesh://pair/...> [your-name]"
  exit 1
fi

if ! command -v node >/dev/null 2>&1; then
  echo "Error: Node.js 20+ is required. Install from https://nodejs.org/"
  exit 1
fi

if ! command -v git >/dev/null 2>&1; then
  echo "Error: git is required."
  exit 1
fi

APP_DIR="${AGENTMESH_INSTALL_DIR:-$HOME/.agentmesh-app}"
REPO_URL="${AGENTMESH_REPO_URL:-https://github.com/bennizri/agentmesh.git}"

if [ ! -d "$APP_DIR/.git" ]; then
  echo "Installing AgentMesh into $APP_DIR..."
  git clone --depth 1 "$REPO_URL" "$APP_DIR"
else
  echo "Updating AgentMesh in $APP_DIR..."
  git -C "$APP_DIR" pull --ff-only >/dev/null 2>&1 || true
fi

cd "$APP_DIR"
if [ ! -d node_modules ] || [ ! -f dist/cli.js ]; then
  echo "Installing dependencies & building..."
  npm install --no-audit --no-fund
  npm run build
fi

if [ -n "$PEER_NAME" ]; then
  exec node dist/cli.js connect "$INVITE_LINK" --name "$PEER_NAME"
else
  exec node dist/cli.js connect "$INVITE_LINK"
fi
