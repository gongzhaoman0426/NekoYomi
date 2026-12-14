#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
ffmpeg -nostdin -v warning -y -i work/silent.mp4 -i work/voice.wav -f ffmetadata -i work/chapters.txt \
  -map 0:v:0 -map 1:a:0 -map_metadata 2 -map_chapters 2 -metadata:s:a:0 language=zho \
  -metadata:s:a:0 handler_name="微软晓晓 · 普通话" -c:v copy -af "aresample=48000,volume=2.5dB,alimiter=limit=0.85:level=disabled:latency=1" \
  -c:a aac -b:a 144k -movflags +faststart work/delivery.mp4
mv work/delivery.mp4 NekoYomi.mp4
