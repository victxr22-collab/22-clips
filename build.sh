#!/usr/bin/env bash
# Rebuild the Windows installer: dist/22-clips-Setup-<version>.exe
# Needs: node/npm, nsis (makensis). Edit app/index.html for editor changes.
set -euo pipefail
cd "$(dirname "$0")"
VERSION=$(node -p "require('./package.json').version")
# FFmpeg for Windows (reads audio from big videos); downloaded once, not kept in git.
if [ ! -f build/bin/ffmpeg.exe ]; then
  echo "Downloading ffmpeg.exe…"
  tmp=$(mktemp -d)
  (cd "$tmp" && npm init -y >/dev/null && npm_config_platform=win32 npm_config_arch=x64 npm i ffmpeg-static@5.3.0 >/dev/null)
  mkdir -p build/bin && cp "$tmp/node_modules/ffmpeg-static/ffmpeg.exe" build/bin/ffmpeg.exe
  rm -rf "$tmp"
fi
rm -rf dist
npx electron-builder --win dir --x64
sed -i "s/^!define VERSION .*/!define VERSION  \"$VERSION\"/" build/installer.nsi
(cd build && makensis -V2 installer.nsi)
ls -lh dist/*.exe
