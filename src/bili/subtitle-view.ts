import type { PlayerData } from './captions'

// Only expose length-delimited fields. Track IDs can be uint64, so consume
// their varints without treating them as field numbers or buffer offsets.
function* fields(bytes: Uint8Array): Generator<[number, Uint8Array]> {
  let pos = 0
  function varint() {
    let value = 0
    for (let i = 0; i < 10; i++) {
      const byte = bytes[pos++]
      if (byte === undefined || (i === 9 && byte > 1)) throw Error('Invalid varint')
      value += (byte & 127) * 2 ** (7 * i)
      if (byte < 128) return value
    }
    throw Error('Invalid varint')
  }

  while (pos < bytes.length) {
    const key = varint()
    if (key < 8 || key > 0xffffffff) throw Error('Invalid field')
    const wire = key & 7
    if (wire === 0) varint()
    else if (wire === 1) pos += 8
    else if (wire === 5) pos += 4
    else if (wire === 2) {
      const size = varint()
      if (size > bytes.length - pos) throw Error('Truncated field')
      yield [key >>> 3, bytes.subarray(pos, pos + size)]
      pos += size
    } else throw Error('Invalid wire type')
    if (pos > bytes.length) throw Error('Truncated field')
  }
}

const utf8 = new TextDecoder('utf-8', { fatal: true })

const subtitleLink =
  /^(?:https:)?\/\/(?:[\w-]+\.)*(?:hdslb\.com|bilibili\.com|bilivideo\.(?:com|cn))\/[^\s\\]+$/i

function readTrack(bytes: Uint8Array) {
  let lan = ''
  let lan_doc = ''
  let subtitle_url = ''
  for (const [id, value] of fields(bytes)) {
    if (id === 3) lan = utf8.decode(value)
    if (id === 4) lan_doc = utf8.decode(value)
    if (id === 5) subtitle_url = utf8.decode(value)
  }
  if (!/^[a-z][a-z0-9_-]*$/i.test(lan)) return
  if (!subtitleLink.test(subtitle_url)) return
  return { lan, lan_doc, subtitle_url }
}

export function parseSubtitleView(bytes: Uint8Array): PlayerData | undefined {
  // SubtitleViewReply.subtitle (1) → VideoSubtitle.subtitles (3).
  // Only this known empty reply is evidence of an empty catalogue.
  if (bytes.length === 2 && bytes[0] === 10 && bytes[1] === 0) return { subtitle: { subtitles: [] } }
  const subtitles = []
  try {
    for (const [field, catalog] of fields(bytes)) {
      if (field !== 1) continue
      for (const [id, item] of fields(catalog)) {
        if (id !== 3) continue
        const track = readTrack(item)
        if (track) subtitles.push(track)
      }
    }
  } catch {
    return undefined
  }
  return subtitles.length ? { subtitle: { subtitles } } : undefined
}
