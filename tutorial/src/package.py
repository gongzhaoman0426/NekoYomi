"""Package the exact inputs for the offline render. Exclude scratch material."""
import json,os,sys
from pathlib import Path
from zipfile import ZIP_DEFLATED,ZIP_STORED,ZipFile
os.chdir(Path(__file__).resolve().parents[1])
def archive(file,paths):
    paths=sorted(set(map(Path,paths)))
    with ZipFile(file,'w',compression=ZIP_DEFLATED,compresslevel=5) as z:
        for p in paths:
            z.write(p, ('NekoYomi-guide/' if 'watch' in sys.argv else 'tutorial/')+p.as_posix(), compress_type=ZIP_STORED if p.suffix in {'.png','.mp3','.mp4'} else ZIP_DEFLATED)
    with ZipFile(file) as z: assert z.testzip() is None
    print(file,len(paths),'files verified')
if 'watch' in sys.argv:
    archive('NekoYomi-watch.zip',['NekoYomi.mp4','NekoYomi.html','NekoYomi.zh-CN.srt','chapters.md'])
else:
    inputs=['README.md','make.sh','package.json','package-lock.json','chapters.md','NekoYomi.zh-CN.srt','work/scenes.json','assets/neko.svg']
    inputs.extend(p for p in Path('src').iterdir() if p.is_file() and p.suffix in ('.html','.py','.sh','.mjs'))
    scenes=json.loads(Path('work/scenes.json').read_text())
    for s in scenes:
        if s['shot'] not in ('intro','outro'):
            inputs.extend('work/shots/'+s['shot']+ext for ext in ('.png','.json'))
        inputs.extend('work/voice/'+s['voice']+ext for ext in ('.mp3','.json'))
    archive('NekoYomi-source.zip',inputs)
