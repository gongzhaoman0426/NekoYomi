# /// script
# requires-python = ">=3.10"
# dependencies = ["edge-tts==7.4.2"]
# ///
import asyncio
import os
import sys

import edge_tts


async def speak(kana):
    voice = edge_tts.Communicate(
        kana,
        "ja-JP-NanamiNeural",
        proxy=os.getenv("HTTPS_PROXY") or os.getenv("https_proxy"),
        connect_timeout=6,
        receive_timeout=10,
    )
    async for chunk in voice.stream():
        if chunk["type"] == "audio":
            sys.stdout.buffer.write(chunk["data"])


if __name__ == "__main__":
    reading = sys.stdin.buffer.read().decode("utf-8")
    asyncio.run(asyncio.wait_for(speak(reading), timeout=16))
