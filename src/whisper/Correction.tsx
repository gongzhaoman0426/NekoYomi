import { useState } from 'react'
import { clock, type Line, type Lesson } from '../lesson'
import { Modal } from '../ui'
import { message } from '../useSource'
import { correctTranscript } from './transcript'

export function Correction({
  lessonId,
  line,
  close,
  update,
}: {
  lessonId: string
  line: Line
  close: () => void
  update: (lesson: Lesson) => void
}) {
  const [value, edit] = useState(line.ja)
  const [error, fail] = useState('')
  const [busy, saving] = useState(false)
  async function save() {
    if (busy) return
    saving(true)
    try {
      const next = await correctTranscript(lessonId, line, value)
      update(next)
      close()
    } catch (e) {
      fail(message(e))
      saving(false)
    }
  }
  return (
    <Modal
      title={'修改转写 · ' + clock(line.start)}
      onClose={() => {
        if (!busy) close()
      }}
    >
      <label>
        日语台词
        <textarea
          autoFocus
          lang="ja"
          rows={4}
          maxLength={1000}
          value={value}
          onChange={(event) => edit(event.target.value)}
        />
      </label>
      <p>保留时间和原始中文轨。保存后重新分词，已有的学习卡不会变动。</p>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      <div className="row right">
        <button className="soft" disabled={busy} onClick={close}>
          取消
        </button>
        <button
          className="primary"
          disabled={busy || !value.trim() || value.trim() === line.ja}
          onClick={() => void save()}
        >
          保存修改
        </button>
      </div>
    </Modal>
  )
}
