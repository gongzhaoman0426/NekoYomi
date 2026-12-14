import { useMemo, useState } from 'react'
import { ExternalLink, SlidersHorizontal } from 'lucide-react'
import { controlVideo } from './bilibili'
import { type Lesson } from './lesson'
import { saveTiming } from './timing'
import { Modal } from './ui'
import './subtitle-timing.css'

type Props = {
  lesson: Lesson
  tabId?: number
  selected: number
  update: (lesson: Lesson) => void
}

export function SubtitleTiming(props: Props) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <button
        className="tag timing-button"
        title="校正日语字幕"
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
      >
        <SlidersHorizontal />
        AJATT 字幕
      </button>
      {open && (
        <Modal title="校正日语字幕" onClose={() => setOpen(false)}>
          <TimingControls {...props} />
        </Modal>
      )}
    </>
  )
}

function TimingControls({ lesson, tabId, selected, update }: Props) {
  const { folder, file, offset } = lesson.community!
  const href =
    'https://github.com/Ajatt-Tools/kitsunekko-mirror/blob/main/subtitles/anime_tv/' +
    encodeURIComponent(folder) +
    '/' +
    encodeURIComponent(file)
  const [value, setValue] = useState<string>()
  const [line, setLine] = useState(selected)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const options = useMemo(
    () =>
      lesson.lines.map(({ ja }, i) => (
        <option value={i} key={i}>
          {i + 1} · {ja}
        </option>
      )),
    [lesson.lines],
  )
  async function save(alignToVideo = false, target = Number(value ?? offset)) {
    setSaving(true)
    setError('')
    try {
      if (alignToVideo && tabId != null) {
        const { time } = await controlVideo(tabId, 'state')
        target = offset + time - lesson.lines[line]!.start
      }
      const next = await saveTiming(lesson, target)
      update(next)
      setValue(undefined)
    } catch (e) {
      setError(e instanceof Error ? e.message : '保存失败，请重试。')
    } finally {
      setSaving(false)
    }
  }
  return (
    <div className="subtitle-timing">
      <div className="timing-source">
        <small>来源 · Ajatt-Tools/kitsunekko-mirror</small>
        <a href={href} target="_blank" rel="noopener noreferrer">
          {file} <ExternalLink />
        </a>
      </div>
      <p>
        字幕版本可能与视频不同。负数让日语字幕提前，正数让它延后。
        {lesson.chinese?.length ? '中文原轨时间不变。' : ''}
      </p>
      <form
        onSubmit={(e) => {
          e.preventDefault()
          void save()
        }}
      >
        <div className="row spread">
          <b>偏移量（秒）</b>
          <button className="link" type="button" disabled={saving} onClick={() => void save(false, 0)}>
            复位
          </button>
        </div>
        <div className="timing-fields">
          <button
            type="button"
            className="soft"
            title="提前 0.5 秒"
            disabled={saving}
            onClick={() => void save(false, offset - 0.5)}
          >
            −0.5
          </button>
          <input
            aria-label="偏移秒数"
            type="number"
            required
            step="any"
            value={value ?? String(offset)}
            onChange={(e) => setValue(e.currentTarget.value)}
          />
          <button
            type="button"
            className="soft"
            title="延后 0.5 秒"
            disabled={saving}
            onClick={() => void save(false, offset + 0.5)}
          >
            +0.5
          </button>
          <button className="primary" disabled={saving}>
            应用
          </button>
        </div>
        <small role="status">
          {saving ? '正在保存…' : '已保存偏移 ' + (offset > 0 ? '+' : '') + offset + ' 秒'}
        </small>
      </form>
      {tabId != null && (
        <div className="timing-sync">
          <b>按台词对齐</b>
          <p>在这句开始时暂停视频，选中对应台词即可校正整集。</p>
          <select aria-label="对齐台词" value={line} onChange={(e) => setLine(Number(e.target.value))}>
            {options}
          </select>
          <button className="soft" disabled={saving} onClick={() => void save(true)}>
            将这句起点对齐当前播放时间
          </button>
        </div>
      )}
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
    </div>
  )
}
