import { isExtension } from './useSource'

const keyFor = (id: string) => 'ny:quote:' + id

export function startChat(lessonId: string, quote?: string) {
  if (!isExtension) return
  // Opening has to happen synchronously in the user's gesture. Session storage
  // also delivers the quote to a panel that has only just started loading.
  void browser.sidePanel.open({ windowId: browser.windows.WINDOW_ID_CURRENT }).catch(() => {
    void browser.tabs.create({
      url: browser.runtime.getURL('/sidepanel.html') + '?lesson=' + encodeURIComponent(lessonId),
    })
  })
  if (quote) void browser.storage.session.set({ [keyFor(lessonId)]: { quote, created: Date.now() } })
}

export function receiveQuotes(lessonId: string, receive: (text: string) => void) {
  if (!isExtension) return
  const session = browser.storage?.session
  if (!session) return
  const key = keyFor(lessonId)
  let active = true
  function read(value?: { quote?: string; created?: number }) {
    if (!active || !value) return
    if (value.quote && value.created && Date.now() - value.created < 60000) receive(value.quote)
    void session.remove(key)
  }
  const listener = (changes: Record<string, { newValue?: unknown }>) => {
    if (changes[key]) read(changes[key]?.newValue as Parameters<typeof read>[0])
  }
  session.onChanged.addListener(listener)
  void session.get(key).then((result) => read(result[key] as Parameters<typeof read>[0]))
  return () => {
    active = false
    // Chrome may have invalidated this side panel while reloading the extension.
    if (browser.runtime?.id) session.onChanged.removeListener(listener)
  }
}
