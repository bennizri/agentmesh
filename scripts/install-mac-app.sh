#!/usr/bin/env bash
set -euo pipefail

if [ "$(uname -s)" != "Darwin" ]; then
  echo "This installer is for macOS only."
  exit 1
fi

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
CLI_JS="$REPO_DIR/dist/cli.js"

if [ ! -f "$CLI_JS" ]; then
  echo "Building AgentMesh first..."
  (cd "$REPO_DIR" && npm run build)
fi

NODE_BIN="$(command -v node)"
CLAUDE_BIN="$(command -v claude || echo "$HOME/.local/bin/claude")"
INSTALL_BASE="/Applications"
if [ ! -w "$INSTALL_BASE" ]; then
  INSTALL_BASE="$HOME/Applications"
  mkdir -p "$INSTALL_BASE"
fi

APP_PATH="$INSTALL_BASE/AgentMesh.app"
CONTENTS="$APP_PATH/Contents"
MACOS_DIR="$CONTENTS/MacOS"
RES_DIR="$CONTENTS/Resources"

rm -rf "$APP_PATH"
mkdir -p "$MACOS_DIR" "$RES_DIR"

# Generate Info.plist
cat > "$CONTENTS/Info.plist" <<'PLIST'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleDevelopmentRegion</key>
  <string>en</string>
  <key>CFBundleDisplayName</key>
  <string>AgentMesh</string>
  <key>CFBundleExecutable</key>
  <string>AgentMesh</string>
  <key>CFBundleIconFile</key>
  <string>AppIcon</string>
  <key>CFBundleIdentifier</key>
  <string>com.agentmesh.app</string>
  <key>CFBundleInfoDictionaryVersion</key>
  <string>6.0</string>
  <key>CFBundleName</key>
  <string>AgentMesh</string>
  <key>CFBundlePackageType</key>
  <string>APPL</string>
  <key>CFBundleShortVersionString</key>
  <string>0.4.0</string>
  <key>CFBundleVersion</key>
  <string>4</string>
  <key>LSMinimumSystemVersion</key>
  <string>12.0</string>
  <key>LSUIElement</key>
  <false/>
</dict>
</plist>
PLIST

# Generate launcher binary
cat > "$MACOS_DIR/AgentMesh" <<EOF
#!/usr/bin/env bash
set -euo pipefail
export PATH="$(dirname "$NODE_BIN"):$(dirname "$CLAUDE_BIN"):/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin"
export AGENTMESH_CLAUDE_BIN="$CLAUDE_BIN"
PORT="\${AGENTMESH_UI_PORT:-4747}"
URL="http://127.0.0.1:\$PORT"
HOME_DIR="\${AGENTMESH_HOME:-\$HOME/.agentmesh}"
mkdir -p "\$HOME_DIR"

# Auto-initialize default identity on first launch if missing
if [ ! -f "\$HOME_DIR/config.json" ]; then
  "$NODE_BIN" "$CLI_JS" init --name "\$(hostname -s 2>/dev/null || whoami)" >/dev/null 2>&1 || true
fi

# If AgentMesh UI is already running, just open it
if curl -fsS --max-time 1 "\$URL/" >/dev/null 2>&1; then
  open "\$URL"
  exit 0
fi

# Start UI server detached in background and wait until ready
nohup "$NODE_BIN" "$CLI_JS" ui --port "\$PORT" --no-open >> "\$HOME_DIR/ui.log" 2>&1 </dev/null &
for _ in 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15; do
  if curl -fsS --max-time 1 "\$URL/" >/dev/null 2>&1; then
    open "\$URL"
    exit 0
  fi
  sleep 0.25
done
open "\$URL"
EOF
chmod +x "$MACOS_DIR/AgentMesh"

# Build crisp native .icns icon using qlmanage/sips/iconutil if available
TMP_ICON="$(mktemp -d)"
trap 'rm -rf "$TMP_ICON"' EXIT

cat > "$TMP_ICON/icon.svg" <<'SVG'
<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 1024 1024">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#4f46e5"/>
      <stop offset="55%" stop-color="#3b82f6"/>
      <stop offset="100%" stop-color="#10b981"/>
    </linearGradient>
  </defs>
  <rect x="44" y="44" width="936" height="936" rx="220" fill="url(#bg)"/>
  <g fill="none" stroke="#ffffff" stroke-width="54" stroke-linecap="round" stroke-linejoin="round">
    <line x1="512" y1="300" x2="310" y2="690"/>
    <line x1="512" y1="300" x2="714" y2="690"/>
    <line x1="350" y1="710" x2="674" y2="710"/>
  </g>
  <circle cx="512" cy="272" r="88" fill="#ffffff"/>
  <circle cx="292" cy="710" r="88" fill="#ffffff"/>
  <circle cx="732" cy="710" r="88" fill="#ffffff"/>
</svg>
SVG

if command -v qlmanage >/dev/null 2>&1 && command -v sips >/dev/null 2>&1 && command -v iconutil >/dev/null 2>&1; then
  qlmanage -t -s 1024 -o "$TMP_ICON" "$TMP_ICON/icon.svg" >/dev/null 2>&1 || true
  PNG_SRC="$TMP_ICON/icon.svg.png"
  if [ -f "$PNG_SRC" ]; then
    ICONSET="$TMP_ICON/AppIcon.iconset"
    mkdir -p "$ICONSET"
    for sz in 16 32 128 256 512; do
      sips -z "$sz" "$sz" "$PNG_SRC" --out "$ICONSET/icon_${sz}x${sz}.png" >/dev/null 2>&1 || true
      sz2=$((sz * 2))
      sips -z "$sz2" "$sz2" "$PNG_SRC" --out "$ICONSET/icon_${sz}x${sz}@2x.png" >/dev/null 2>&1 || true
    done
    iconutil -c icns "$ICONSET" -o "$RES_DIR/AppIcon.icns" >/dev/null 2>&1 || true
  fi
fi

# Refresh LaunchServices metadata so Finder/Spotlight picks up the icon immediately
touch "$APP_PATH"
echo "Installed macOS app: $APP_PATH"
echo "You can now open AgentMesh from Spotlight, Applications, or drag it to your Dock!"
