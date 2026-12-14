"""Generate a local, network-free companion player using the exact edit timecodes."""
import json,subprocess,base64
from pathlib import Path
ROOT=Path(__file__).resolve().parents[1]
t=json.loads((ROOT/'work/timeline.json').read_text())
parts=[]
for s in t['scenes']:
    start=s['first']
    parts.append(dict(ch=s['ch'],title=''.join(s['title']),tip='  '.join(s['tip']),t=start/t['fps'],
                      cues=[[round((start+ts)/t['fps'],3),txt] for txt,ts in zip(s['lines'],s['ts'])]))
data=json.dumps(dict(items=parts,chapters=t['chapters']),ensure_ascii=False,separators=(',',':')).replace('<','\\u003c')
template=(ROOT/'src/player.html').read_text()
if (ROOT/'NekoYomi.mp4').is_file():
    poster=subprocess.check_output(['ffmpeg','-v','error','-ss','3.1','-i',str(ROOT/'NekoYomi.mp4'),'-frames:v','1','-q:v','3','-f','image2pipe','-c:v','mjpeg','pipe:1'])
    template=template.replace('<video id="movie"','<video poster="data:image/jpeg;base64,'+base64.b64encode(poster).decode('ascii')+'" id="movie"')
(ROOT/'NekoYomi.html').write_text(template.replace('/*DATA*/',data).replace('<!--NEKO-->',(ROOT/'assets/neko.svg').read_text()))
