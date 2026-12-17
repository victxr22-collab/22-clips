#!/usr/bin/env bash
# Rebuild the Windows installer: dist/22-clips-Setup-<version>.exe
# Needs: node/npm, nsis (makensis). Edit app/index.html for editor changes.
set -euo pipefail
cd "$(dirname "$0")"
VERSION=$(node -p "require('./package.json').version")
rm -rf dist
npx electron-builder --win dir --x64
sed -i "s/^!define VERSION .*/!define VERSION  \"$VERSION\"/" build/installer.nsi
(cd build && makensis -V2 installer.nsi)
ls -lh dist/*.exe
