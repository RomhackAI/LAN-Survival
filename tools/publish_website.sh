#!/usr/bin/env bash
# Prepares public/ - the browser build as deployed to Cloudflare Workers
# (wrangler.jsonc + worker.js in the repo root). The engine file is stored
# gzipped; worker.js serves it with Content-Encoding: gzip.
#
#   tools/export_builds.sh && tools/publish_website.sh && git add public && git commit && git push
set -eu
cd "$(dirname "$0")/.."
SRC="${WEB_DIR:-build/web}"
if [ ! -f "$SRC/index.html" ]; then
  echo "No website build in $SRC - run tools/export_builds.sh first."; exit 1
fi
rm -rf public && mkdir public
cp "$SRC"/* public/
gzip -9 -c "$SRC/index.wasm" > public/index.wasm.gz
rm -f public/index.wasm
touch public/.gdignore            # keep the Godot editor from importing the deployed files
echo "public/ ready: $(du -sh public | cut -f1) (engine gzipped: $(du -h public/index.wasm.gz | cut -f1))"
ls public
