#!/usr/bin/env bash
# Install Diagram Studio as a desktop app for the current user (Omarchy, Arch, and any Linux desktop).
#
#   npm run install:linux        build if needed, then install / update
#   npm run uninstall:linux      remove it again
#
# No sudo and no FUSE: it installs the unpacked Electron build, a launcher entry (Super + Space on
# Omarchy), icons, and a `diagram-studio` command in ~/.local/bin.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
APP_ID="diagram-studio"
DATA_HOME="${XDG_DATA_HOME:-$HOME/.local/share}"
INSTALL_DIR="$DATA_HOME/$APP_ID"
BIN_DIR="$HOME/.local/bin"
DESKTOP_FILE="$DATA_HOME/applications/$APP_ID.desktop"
ICON_ROOT="$DATA_HOME/icons/hicolor"

case "$(uname -m)" in
  x86_64) UNPACKED="$ROOT/dist/linux-unpacked" ;;
  aarch64|arm64) UNPACKED="$ROOT/dist/linux-arm64-unpacked" ;;
  *) echo "Unsupported architecture: $(uname -m)"; exit 1 ;;
esac

if [[ "${1:-}" == "--uninstall" ]]; then
  rm -rf "$INSTALL_DIR" "$BIN_DIR/$APP_ID" "$DESKTOP_FILE"
  find "$ICON_ROOT" -name "$APP_ID.png" -delete 2>/dev/null || true
  update-desktop-database "$DATA_HOME/applications" &>/dev/null || true
  gtk-update-icon-cache "$ICON_ROOT" &>/dev/null || true
  echo "Diagram Studio removed. Your projects stay in ~/.config/Diagram Studio (delete it to wipe them)."
  exit 0
fi

# 1. Build the unpacked app if it's missing or older than the source.
needs_build=0
if [[ ! -x "$UNPACKED/$APP_ID" ]]; then
  needs_build=1
elif [[ -n "$(find "$ROOT/electron" "$ROOT/lib" "$ROOT/public" "$ROOT/skills" "$ROOT/server.js" "$ROOT/package.json" -newer "$UNPACKED/$APP_ID" -print -quit)" ]]; then
  needs_build=1
fi
if (( needs_build )); then
  echo "Building Diagram Studio…"
  cd "$ROOT"
  [[ -d node_modules ]] || npm ci
  npx electron-builder --linux dir --publish never
fi

# 2. Copy the app (replace any previous version atomically).
mkdir -p "$DATA_HOME" "$BIN_DIR" "$DATA_HOME/applications"
rm -rf "$INSTALL_DIR.new"
cp -a "$UNPACKED" "$INSTALL_DIR.new"
rm -rf "$INSTALL_DIR"
mv "$INSTALL_DIR.new" "$INSTALL_DIR"

# 3. Command-line launcher. Native Wayland on Hyprland/Omarchy, X11 elsewhere.
cat >"$BIN_DIR/$APP_ID" <<EOF
#!/usr/bin/env bash
exec "$INSTALL_DIR/$APP_ID" --ozone-platform-hint=auto --enable-wayland-ime "\$@"
EOF
chmod +x "$BIN_DIR/$APP_ID"

# 4. Icons in the user's hicolor theme.
for png in "$ROOT"/build/icons/*x*.png; do
  size="$(basename "$png" .png)"
  mkdir -p "$ICON_ROOT/$size/apps"
  cp "$png" "$ICON_ROOT/$size/apps/$APP_ID.png"
done
gtk-update-icon-cache "$ICON_ROOT" &>/dev/null || true

# 5. Launcher entry (shows in Super + Space on Omarchy, and in any app menu).
cat >"$DESKTOP_FILE" <<EOF
[Desktop Entry]
Version=1.0
Type=Application
Name=Diagram Studio
GenericName=Diagram Editor
Comment=Editorial diagrams from prompts, imports and project maps
Exec=$BIN_DIR/$APP_ID %U
Icon=$APP_ID
Terminal=false
Categories=Graphics;Development;Office;
Keywords=diagram;uml;architecture;sequence;flowchart;system design;research;
StartupNotify=true
StartupWMClass=$APP_ID
EOF
chmod +x "$DESKTOP_FILE"
update-desktop-database "$DATA_HOME/applications" &>/dev/null || true

echo
echo "Diagram Studio installed."
echo "  Open it: Super + Space → \"Diagram Studio\", or run: $APP_ID"
command -v claude >/dev/null 2>&1 \
  && echo "  Claude Code found: choose \"Claude Code (your subscription)\" in Settings (it's the default)." \
  || echo "  For your Claude subscription, install Claude Code and run 'claude' once to sign in."
command -v python3 >/dev/null 2>&1 || echo "  Install python3 to enable diagram checks and imports."
[[ ":$PATH:" == *":$BIN_DIR:"* ]] || echo "  Note: $BIN_DIR is not on your PATH; the launcher entry still works."
