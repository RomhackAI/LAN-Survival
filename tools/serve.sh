#!/bin/bash
# Serve the game locally: http://localhost:8000
cd "$(dirname "$0")/.."
echo "WebSurvival running at http://localhost:8000  (Ctrl+C to stop)"
python3 -m http.server 8000
