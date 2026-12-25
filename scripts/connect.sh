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

NODE_MAJOR=$(node -p "Number(process.versions.node.split('.')[0])" 2>/dev/null || echo 0)
if [ "$NODE_MAJOR" -lt 20 ]; then
  echo "Error: Node.js 20+ is required (found $(node -v)). Upgrade at https://nodejs.org/"
  exit 1
fi

if ! command -v git >/dev/null 2>&1; then
  echo "Error: git is required."
  exit 1
fi

APP_DIR="${AGENTMESH_INSTALL_DIR:-$HOME/.agentmesh-app}"
REPO_URL="${AGENTMESH_REPO_URL:-https://github.com/bennizri/agentmesh.git}"

# Written only after a successful build, so a failed build is tried again on the next run.
BUILT_MARKER="$APP_DIR/dist/.built-commit"

if [ ! -d "$APP_DIR/.git" ]; then
  echo "Installing AgentMesh into $APP_DIR..."
  git clone --depth 1 "$REPO_URL" "$APP_DIR"
else
  echo "Updating AgentMesh in $APP_DIR..."
  if ! PULL_OUTPUT=$(git -C "$APP_DIR" pull --ff-only 2>&1); then
    echo "Warning: could not update AgentMesh. Continuing with the installed version." >&2
    echo "$PULL_OUTPUT" >&2
  fi
fi

cd "$APP_DIR"
HEAD_COMMIT=$(git rev-parse HEAD)
BUILT_COMMIT=$(cat "$BUILT_MARKER" 2>/dev/null || echo "")
if [ "$BUILT_COMMIT" != "$HEAD_COMMIT" ] || [ ! -d node_modules ] || [ ! -f dist/cli.js ]; then
  echo "Installing dependencies & building..."
  npm install --no-audit --no-fund
  npm run build
  echo "$HEAD_COMMIT" > "$BUILT_MARKER"
fi

# Best-effort global CLI link so 'agentmesh' works in new terminals
npm link >/dev/null 2>&1 || true

echo ""
echo "MCP config for Claude Code / Cursor / Codex / T3 Code:"
echo "  command: node"
echo "  args:    [\"$APP_DIR/dist/cli.js\", \"mcp\"]"
echo ""

if [ -n "$PEER_NAME" ]; then
  exec node dist/cli.js connect --name "$PEER_NAME" -- "$INVITE_LINK"
else
  exec node dist/cli.js connect -- "$INVITE_LINK"
fi
