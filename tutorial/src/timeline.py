"""Build the frame-accurate edit, narration track, chapter markers and closed captions."""
from pathlib import Path
import re, math, os, json, wave, subprocess
from array import array
from concurrent.futures import ThreadPoolExecutor
from lesson import chapters,scenes as written
root=Path(__file__).resolve().parent.parent
os.chdir(root)
FPS=24
SR=24000
UNIT=SR//FPS
S=json.loads(Path('work/scenes.json').read_text())
assert written==[{k:v for k,v in s.items() if k!='voice'} for s in S],'Rerun voice.py to update lines'
def decode(s):
    path='work/voice/'+s['voice']
    data=array('h',subprocess.check_output(['ffmpeg','-v','error','-i',path+'.mp3','-ac','1','-ar',str(SR),'-f','s16le','-']))
    words=json.loads(Path(path+'.json').read_text())
    norm=lambda text: re.sub(r'\W','',text).lower()
    assert norm(''.join(s['lines']))==norm(''.join(w['text'] for w in words))
    wstart=[0]
    for w in words: wstart.append(wstart[-1]+len(norm(w['text'])))
    times=[0]
    for i in range(1,len(s['lines'])):
        n=len(norm(''.join(s['lines'][:i])))
        a=min(range(len(words)),key=lambda j:abs(wstart[j]-n))
        times.append(round((words[a]['offset']*1e-7-0.04)*FPS))
    end=(words[-1]['offset']+words[-1]['duration'])*1e-7
    extent=next((j for j in range(len(data)-1,0,-1) if abs(data[j])>90),len(data))
    assert end < len(data)/SR+.1,(path,end,len(data)/SR)
    data=data[:int(max(end*SR,extent)+0.10*SR)]
    return data,times
def tcode(fr,mode='srt'):
    ms=round(fr*1000/FPS)
    m,s=divmod(ms//1000,60)
    return f'{m:02d}:{s:02d}' if mode=='clock' else f'{m//60:02d}:{m%60:02d}:{s:02d},{ms%1000:03d}'
frames=0
audio=array('h')
cues=[]
marks=[]
hits=[]
with ThreadPoolExecutor(4) as pool:
 for i,(s,(pcm,ts)) in enumerate(zip(S,pool.map(decode,S))):
    new=(not i or S[i-1]['ch']!=s['ch'])
    if new: marks.append([frames,chapters[s['ch']]])
    start=11 if new else 6
    if i==0:start=14
    tail=11 if i==len(S)-1 else 4
    span=math.ceil(len(pcm)/UNIT)+start+tail
    s.update(first=frames,duration=span,ts=[0]+[k+start for k in ts[1:]],new=new)
    if new:hits.append((frames,True))
    audio.extend([0]*UNIT*start)
    audio.extend(pcm)
    for j,line in enumerate(s['lines']):
        local=s['ts'][j]
        if j and j<len(s['focus']) and s['focus'][j]!=s['focus'][j-1]:
            hits.append((frames+local+3,False))
        a=frames+(local if j else start-2)
        b=frames+(s['ts'][j+1] if j<len(ts)-1 else span-tail+2)
        cues.append((a,b,line))
    frames+=span
    audio.extend([0]*(UNIT*frames-len(audio)))
assert len(audio)==frames*UNIT
# Quiet, original two-note chapter motif. Every sound is synthesized.
def tone(f,hz,gain,duration):
    for i in range(round(duration*SR)):
        t=i/SR
        k=int(f*UNIT+i)
        if k>=len(audio):break
        v=(math.sin(2*math.pi*t*hz)+.14*math.sin(4*math.pi*t*hz))*min(1,t/.009)*math.exp(-6.0*t/duration)
        audio[k]=max(-32760,min(32760,audio[k]+round(v*gain)))
for f,new in hits:
    if new: tone(f+1,659.255,1750,.47);tone(f+4.4,987.767,1250,.53)
    else: tone(f,820,240,.048)
with wave.open('work/voice.wav','w') as wav:
    wav.setparams((1,2,SR,len(audio),'NONE','not compressed'))
    wav.writeframes(audio.tobytes())
Path('NekoYomi.zh-CN.srt').write_text(''.join(f'{n+1}\n{tcode(a)} --> {tcode(b)}\n{line}\n\n' for n,(a,b,line) in enumerate(cues)))
Path('work/chapters.txt').write_text(';FFMETADATA1\ntitle=NekoYomi · 看视频，学日语\nartist=NekoYomi\n'+''.join(f'[CHAPTER]\nTIMEBASE=1/{FPS}\nSTART={a}\nEND={b}\ntitle={ch}\n' for (a,ch),(b,_) in zip(marks,marks[1:]+[(frames,'')])))
Path('work/timeline.json').write_text(json.dumps(dict(fps=FPS,frames=frames,scenes=S,chapters=chapters,marks=marks),ensure_ascii=False,indent=2))
Path('chapters.md').write_text('# NekoYomi 使用指南\n\n'+''.join(f'- {tcode(a,"clock")}　{ch}\n' for a,ch in marks))
print(len(S),'shots',len(cues),'captions',frames,'frames',tcode(frames))
