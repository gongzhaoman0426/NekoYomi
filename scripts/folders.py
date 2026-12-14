"""Join AJATT's public title directory to the local bangumi-data mappings.
The optional input is a saved catalog HTML page. No subtitle files are fetched.
"""
from collections import defaultdict
from html.parser import HTMLParser
from pathlib import Path
import json
import re
import subprocess
import sys
import unicodedata

ROOT = Path(__file__).resolve().parent.parent / 'public'


def key(title):
    title = unicodedata.normalize('NFKC', title).casefold()
    return re.sub(r'[\s・.\-:!?,、~〜×\[\]]', '', title)


def alternate(title):
    # Prefer the original key. Only try alternate typography and equivalent
    # season labels when it has no match. Never remove the season number.
    title = re.sub(r'[\W_]', '', title)
    title = re.sub(r'第?([0-9]+)(?:期|シーズン|シリーズ)', r'season\1', title)
    return re.sub(r'([0-9]+)(?:st|nd|rd|th)season', r'season\1', title)


class Titles(HTMLParser):
    def __init__(self):
        super().__init__()
        self.names = defaultdict(set)
        self.row = None
        self.cell = None

    def handle_starttag(self, tag, attrs):
        info = dict(attrs)
        if tag == 'tr':
            self.row = {} if info.get('data-entry-type') == 'anime_tv' else None
        elif tag == 'td':
            self.cell = info.get('class')

    def handle_data(self, data):
        if self.row is not None and self.cell in ('entry_name', 'japanese_name'):
            self.row[self.cell] = self.row.get(self.cell, '') + data

    def handle_endtag(self, tag):
        if tag == 'td':
            self.cell = None
        if tag == 'tr' and self.row is not None:
            title = key(self.row.get('japanese_name', ''))
            folder = self.row.get('entry_name', '').strip()
            if title and folder and '/' not in folder and folder not in ('.', '..'):
                self.names[title].add(folder)
            self.row = None


parser = Titles()
page = Path(sys.argv[1]).read_bytes() if len(sys.argv) > 1 else subprocess.check_output([
    'curl', '-q', '--proxy', '', '--noproxy', '*', '--compressed', '-fsSL',
    '--max-time', '120', 'https://subtitles.ajatt.top/'
])
parser.feed(page.decode('utf-8'))
parser.close()
if len(parser.names) < 1000 or b'</html>' not in page.lower():
    raise RuntimeError('AJATT catalog incomplete, retaining installed index')
series = json.loads((ROOT / 'series.json').read_text(encoding='utf-8'))
variants = defaultdict(set)
for title, folders in parser.names.items():
    variants[alternate(title)].update(folders)
matches = {}
for media_id, item in series.items():
    title = key(item['title'])
    folders = parser.names.get(title) or variants.get(alternate(title), set())
    # Candidates only. The runtime still checks the folder's AniList ID.
    if len(folders) == 1:
        matches[media_id] = next(iter(folders))
(ROOT / 'folders.json').write_text(json.dumps(matches, ensure_ascii=False, separators=(',', ':')) + '\n', encoding='utf-8')
print(f'{len(matches)} unique directory candidates among {len(series)} Bilibili entries')
