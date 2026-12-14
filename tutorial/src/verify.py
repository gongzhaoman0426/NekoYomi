"""Validate streams, chapter boundaries, cue alignment and loudness."""
from pathlib import Path
import json,os,re,subprocess
os.chdir(Path(__file__).resolve().parents[1])
T=json.loads(Path('work/timeline.json').read_text())
video='NekoYomi.mp4'
meta=json.loads(subprocess.check_output(['ffprobe','-v','error','-show_chapters','-show_streams','-show_format','-of','json',video]))
v,a=meta['streams'][:2]
assert (v['codec_name'],v['width'],v['height'],v['pix_fmt'])==('h264',1920,1080,'yuv420p'),v
assert int(v['nb_frames'])==T['frames']
assert a['codec_name']=='aac' and a['sample_rate']=='48000'
assert abs(float(v['duration'])-float(a['duration']))<1/T['fps']
assert abs(float(v['duration'])-T['frames']/T['fps'])<.002
assert len(meta['chapters'])==len(T['marks'])
for c,(at,title) in zip(meta['chapters'],T['marks']):
    assert c['tags']['title']==title and abs(float(c['start_time'])-at/T['fps'])<.01
S=Path('NekoYomi.zh-CN.srt').read_text().strip().split('\n\n')
assert [p.splitlines()[2] for p in S]==[l for s in T['scenes'] for l in s['lines']]
end=0
def time(value):
    h,m,s,ms=map(int,re.split(r'[,:]',value))
    return 3600*h+60*m+s+ms/1000
for part in S:
    start,stop=map(time,part.splitlines()[1].split(' --> '))
    assert start>=end and stop>start and stop<float(a['duration'])
    end=stop
print('Video',v['duration'],'s',v['nb_frames'],'frames. Audio',a['duration'],'s.',len(S),'caption cues.',len(T['marks']),'chapters.',flush=True)
log=subprocess.run(['ffmpeg','-hide_banner','-nostats','-xerror','-i',video,'-map','0:a:0','-af','ebur128=peak=true','-f','null','-'],capture_output=True,text=True,check=True).stderr
summary=log.split('Summary:')[-1]
loudness=float(re.search(r'I:\s*([-.\d]+) LUFS',summary).group(1))
peak=float(re.search(r'Peak:\s*([-.\d]+) dBFS',summary).group(1))
print('Integrated loudness',loudness,'LUFS, True peak',peak,'dBFS.',flush=True)
assert peak<0 and -21<loudness<-14
subprocess.run(['ffmpeg','-v','error','-xerror','-i',video,'-map','0:v:0','-f','null','-'],check=True)
print('Decoded entire video without errors.')
