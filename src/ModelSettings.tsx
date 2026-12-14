import { useEffect, useState } from 'react'
import { ChevronDown, RefreshCw, SlidersHorizontal } from 'lucide-react'
import { chatGptModels, type ChatGptModel } from './native'
import { savePreferences, watchPreferences, type ModelPreferences } from './model-preferences'
import { Loader } from './ui'
import { message } from './useSource'
import './model-settings.css'

const labels: Record<string, string> = {
  none: '关闭',
  minimal: '最低',
  low: '低',
  medium: '中',
  high: '高',
  xhigh: '超高',
  max: '最高',
}

function effortLabel(level: string) {
  return Object.hasOwn(labels, level) ? labels[level] : level
}

function usePreferences() {
  const [choice, setChoice] = useState<ModelPreferences>()
  useEffect(() => watchPreferences(setChoice), [])
  return choice
}

// The compact button only reads local preferences. Opening settings is what
// requests the current account's catalog, even when switching connections.
export function ModelButton({ open }: { open: () => void }) {
  const choice = usePreferences()
  const name = choice?.modelName || choice?.model || '自动'
  const effort = choice?.reasoningEffort && effortLabel(choice.reasoningEffort)
  return (
    <button
      type="button"
      className="model-button"
      aria-label="选择模型和思考强度"
      aria-haspopup="dialog"
      title={`ChatGPT 模型 · ${name}　思考强度 · ${effort || '模型默认'}`}
      onClick={open}
    >
      {!choice?.model && <SlidersHorizontal />}
      <span>{name}</span>
      {effort && <b>{effort}</b>}
      <ChevronDown />
    </button>
  )
}

export function ModelSettings() {
  const choice = usePreferences()
  const [models, setModels] = useState<ChatGptModel[]>([])
  const [refresh, reload] = useState(0)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [loadError, reportLoad] = useState('')
  const [saveError, reportSave] = useState('')
  useEffect(() => {
    const task = new AbortController()
    setLoading(true)
    reportLoad('')
    void chatGptModels(task.signal)
      .then(setModels)
      .catch((e) => {
        if (!task.signal.aborted) reportLoad(message(e))
      })
      .finally(() => {
        if (!task.signal.aborted) setLoading(false)
      })
    return () => task.abort()
  }, [refresh])

  const model = choice?.model || ''
  const effort = choice?.reasoningEffort || ''
  const lookup = (slug: string) => (slug ? models.find((m) => m.slug === slug) : models[0])
  const current = lookup(model)
  const invalidModel = !!model && !current
  const invalidEffort = !!effort && !current?.efforts.includes(effort)
  async function save(slug: string, level: string) {
    const selected = lookup(slug)
    setSaving(true)
    reportSave('')
    try {
      await savePreferences({
        model: slug,
        modelName: selected?.name,
        reasoningEffort: selected?.efforts.includes(level) ? level : undefined,
      })
    } catch {
      reportSave('未能保存模型设置，请重新选择。')
    } finally {
      setSaving(false)
    }
  }

  return (
    <section className="setting model-settings">
      <div className="row full">
        <h3>AI 设置</h3>
        <button
          className="icon"
          aria-label="刷新模型列表"
          title="刷新模型列表"
          disabled={loading || saving}
          onClick={() => reload((n) => n + 1)}
        >
          <RefreshCw />
        </button>
        {(model || effort) && (
          <button className="link right" disabled={saving || loading} onClick={() => void save('', '')}>
            恢复默认
          </button>
        )}
      </div>
      {loading && !models.length && <Loader>正在读取账号的可用模型…</Loader>}
      {models.length > 0 && choice && (
        <>
          <label>
            ChatGPT 模型
            <select
              aria-label="ChatGPT 模型"
              value={model}
              disabled={loading || saving}
              onChange={(e) => void save(e.target.value, effort)}
            >
              <option value="">自动 · {models[0]!.name}</option>
              {invalidModel && (
                <option value={model} disabled>
                  不可用 · {choice.modelName || model}
                </option>
              )}
              {models.map((m) => (
                <option key={m.slug} value={m.slug}>
                  {m.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            思考强度
            <select
              aria-label="思考强度"
              value={effort}
              disabled={loading || saving || !current || (!current.efforts.length && !effort)}
              onChange={(e) => void save(model, e.target.value)}
            >
              <option value="">
                模型默认{current?.defaultEffort && ' · ' + effortLabel(current.defaultEffort)}
              </option>
              {invalidEffort && (
                <option value={effort} disabled>
                  不可用 · {effortLabel(effort)}
                </option>
              )}
              {current?.efforts.map((level) => (
                <option key={level} value={level}>
                  {effortLabel(level)}
                </option>
              ))}
            </select>
          </label>
          {invalidModel || invalidEffort ? (
            <p role="alert" className="error">
              当前账号或模型不支持已保存的选择，请重新选择或恢复默认。
            </p>
          ) : (
            <p>
              {!current?.efforts.length
                ? '该模型仅支持默认强度。'
                : current.inferred
                  ? '账号没有列出强度档位，若请求失败可选「模型默认」。'
                  : '思考强度越高，通常等待越久。'}
              选择会自动保存，下一次提问、查词、制卡或处理字幕时生效。
            </p>
          )}
        </>
      )}
      {loadError && (
        <div role="alert" className="error">
          {loadError}{' '}
          <button className="link" onClick={() => reload((n) => n + 1)}>
            重试
          </button>
        </div>
      )}
      {saveError && (
        <p role="alert" className="error">
          {saveError}
        </p>
      )}
    </section>
  )
}
