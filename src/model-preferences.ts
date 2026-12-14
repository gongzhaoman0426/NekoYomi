export type ModelPreferences = {
  model?: string
  modelName?: string
  reasoningEffort?: string
}

const key = 'ny:chatgpt:model'

function preferences(value: unknown): ModelPreferences {
  const choice = value as ModelPreferences | null
  const result: ModelPreferences = {}
  if (typeof choice?.model === 'string' && choice.model) {
    result.model = choice.model
    if (typeof choice.modelName === 'string') result.modelName = choice.modelName
  }
  if (typeof choice?.reasoningEffort === 'string' && choice.reasoningEffort)
    result.reasoningEffort = choice.reasoningEffort
  return result
}

export async function readPreferences() {
  return preferences((await browser.storage.local.get(key))[key])
}

export function savePreferences(choice: ModelPreferences) {
  return browser.storage.local.set({ [key]: preferences(choice) })
}

export function watchPreferences(change: (value: ModelPreferences) => void) {
  let current = true
  function update(changes: Record<string, { newValue?: unknown }>, area: string) {
    if (area !== 'local' || !changes[key]) return
    current = false
    change(preferences(changes[key].newValue))
  }
  browser.storage.onChanged.addListener(update)
  void readPreferences()
    .then((value) => {
      if (current) change(value)
    })
    .catch(() => {
      if (current) change({})
    })
  return () => {
    current = false
    browser.storage.onChanged.removeListener(update)
  }
}
