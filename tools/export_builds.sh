#!/usr/bin/env bash
# Exports standalone builds (Linux, Windows, macOS, Web) and packs them into dist/
# together with HOW_TO_PLAY.txt - send that folder to your friends.
#
#   tools/export_builds.sh [godot-binary]
# Requires the export templates once: Editor > Manage Export Templates > Download.
set -u
cd "$(dirname "$0")/.."
GODOT="${1:-}"
if [ -z "$GODOT" ]; then
  for c in godot "$HOME/godot/Godot_v4.4.1-stable_linux.x86_64"; do
    if command -v "$c" >/dev/null 2>&1 || [ -x "$c" ]; then GODOT="$c"; break; fi
  done
fi
echo "Using $GODOT"
"$GODOT" --headless --path . --import > /dev/null 2>&1
mkdir -p build/linux build/windows build/macos build/web dist
for preset in Linux Windows macOS Web; do
  echo "--- exporting $preset"
  "$GODOT" --headless --path . --export-release "$preset" 2>&1 | grep -E "^ERROR|^WARNING|failed" | grep -v "still in use" || true
done
rm -rf dist && mkdir -p dist && touch dist/.gdignore build/.gdignore
cp build/linux/LAN-Survival.x86_64 dist/LAN-Survival-Linux
cp build/windows/LAN-Survival.exe dist/
cp build/macos/LAN-Survival.zip dist/LAN-Survival-macOS.zip
rm -rf dist/website && cp -r build/web dist/website
cp tools/serve_website.sh tools/website_server.py dist/website/
cp tools/HOW_TO_PLAY.txt dist/
if command -v zip >/dev/null 2>&1; then
  (cd dist && zip -qr LAN-Survival-Windows.zip LAN-Survival.exe HOW_TO_PLAY.txt)
  (cd dist && zip -qr LAN-Survival-Website.zip website HOW_TO_PLAY.txt)
fi
echo "Done. Send the contents of dist/:"
ls -la dist
