#!/bin/bash
# Copy the game into public/ for the Cloudflare Worker (wrangler.jsonc points there).
# Deploy with: npx wrangler deploy
set -e
cd "$(dirname "$0")/.."
rm -rf public
mkdir -p public/js public/css
cp index.html public/
cp js/*.js public/js/
cp css/*.css public/css/
echo "public/ updated: $(find public -type f | wc -l) files, $(du -sh public | cut -f1)"
