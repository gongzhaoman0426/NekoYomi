# /// script
# requires-python = ">=3.10"
# dependencies = ["edge-tts==7.4.2"]
# ///
import asyncio,edge_tts,pathlib,os,hashlib,json
ROOT=pathlib.Path(__file__).resolve().parents[1]
VOICE="zh-CN-XiaoxiaoNeural"
RATE="+4%"
def voicefile(line):
    return ROOT/'work/voice'/(hashlib.sha1((VOICE+RATE+line).encode()).hexdigest()[:14]+'.mp3')
async def speak(line):
    path=voicefile(line)
    path.parent.mkdir(exist_ok=True,parents=True)
    if path.exists() and path.with_suffix('.json').exists():return
    for n in range(5):
        try:
            v=edge_tts.Communicate(line,VOICE,rate=RATE,boundary="WordBoundary",connect_timeout=8,receive_timeout=25,proxy=os.environ.get('TUTORIAL_VOICE_PROXY'))
            buf=bytearray()
            words=[]
            async for p in v.stream():
                if p['type']=='audio':buf.extend(p['data'])
                else: words.append(p)
            if not words or len(buf)<2000: raise ValueError('Empty speech')
            path.write_bytes(buf)
            path.with_suffix('.json').write_text(json.dumps(words,ensure_ascii=False))
            print(path.name,len(buf),line[:18],flush=True)
            return
        except Exception as e:
            print(n,repr(e),flush=True)
            if n>=4:raise
            await asyncio.sleep(2+n*3)

async def main():
    from lesson import scenes
    semaphore=asyncio.Semaphore(3)
    async def job(s):
        line=''.join(s["lines"])
        s["voice"]=voicefile(line).stem
        async with semaphore: await speak(line)
    await asyncio.gather(*(job(s) for s in scenes))
    (ROOT/'work/scenes.json').write_text(json.dumps(scenes,ensure_ascii=False,indent=2))
if __name__=="__main__": asyncio.run(main())
