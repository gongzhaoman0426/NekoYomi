#!/bin/sh
set -eu
cd "$(dirname "$0")"
if [ ! -d node_modules/@napi-rs/canvas ]; then
  npm ci --no-audit --no-fund
fi
if [ "${CAPTURE:-0}" = 1 ]; then
  for name in setup capture-media capture-study capture-chat; do node "src/$name.mjs"; done
fi
if [ "${SPEAK:-0}" = 1 ]; then uv run --script src/voice.py; fi
python3 src/timeline.py
node src/render.mjs
sh src/mux.sh
python3 src/player.py
python3 src/verify.py
