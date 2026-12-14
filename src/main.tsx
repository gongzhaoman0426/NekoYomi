import { lazy, Suspense, useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { useLiveQuery } from 'dexie-react-hooks'
import {
  BookMarked,
  GalleryVerticalEnd,
  Settings2,
  Upload,
  MessageCircle,
  History,
  Clapperboard,
  X,
  BookOpen,
  Languages,
} from 'lucide-react'
import { db } from './db'
import { schedule } from './review-queue'
import { useSource, isPanel, openVideo, isExtension, isReader } from './useSource'
import { Study } from './Study'
import { VocabularyProvider } from './Word'
import { useVocabulary } from './JapaneseText'
import { Reviews, Vocabulary } from './Review'
import { GrammarReview } from './GrammarReview'
import { BiliIcon, Loader, YouTubeIcon } from './ui'
import { Settings, Library, Importer } from './Dialogs'
import type { Lesson } from './lesson'
import { closeReader, getReaderTab } from './reader'
import { startChat } from './ask'
import './style.css'

const ChatPanel = lazy(() => import('./ChatPanel'))
type Page = 'study' | 'words' | 'review' | 'grammar'
function initialPage(): Page {
  const value = new URLSearchParams(location.search).get('view')
  return !isReader && (value === 'words' || value === 'review' || value === 'grammar') ? value : 'study'
}

function App({ readerTab }: { readerTab?: number }) {
  const source = useSource(readerTab)
  const [page, show] = useState<Page>(initialPage)
  const [dialog, open] = useState<'settings' | 'library' | 'import'>()
  const [drawer, preview] = useState<{ quote?: string }>()
  const onClose = () => open(undefined)
  const navigate = (view: Page) => {
    show(view)
    if (isPanel || isReader) return
    const url = new URL(location.href)
    if (view === 'study') url.searchParams.delete('view')
    else url.searchParams.set('view', view)
    history.replaceState(null, '', url)
  }
  const go = () => navigate('study')
  const choose = (lesson: Lesson) => {
    source.choose(lesson)
    onClose()
    go()
    if (drawer) preview({})
  }
  const importText = () => open('import')
  const settings = () => open('settings')
  const library = () => open('library')
  const ask = (quote?: string) => {
    if (isExtension) startChat(source.lesson.id, quote)
    else preview({ quote })
  }
  const props = { source, settings, library, importText }
  const chat = (
    <Suspense
      fallback={
        <div className="empty">
          <Loader>正在打开对话…</Loader>
        </div>
      }
    >
      <ChatPanel
        {...props}
        key={source.lesson.id}
        initialQuote={drawer?.quote}
        close={drawer ? () => preview(undefined) : undefined}
        goTo={
          drawer
            ? (view: Page) => {
                preview(undefined)
                navigate(view)
              }
            : undefined
        }
      />
    </Suspense>
  )
  return (
    <VocabularyProvider settings={settings}>
      <div className={isPanel ? 'window panel' : isReader ? 'window reader' : 'window'}>
        {isPanel ? (
          chat
        ) : (
          <Workspace {...props} page={page} go={go} navigate={navigate} ask={ask} readerTab={readerTab} />
        )}
        {drawer && (
          <>
            <button className="chat-dim" aria-label="关闭面板" onClick={() => preview(undefined)} />
            <aside className="chat-drawer">{chat}</aside>
          </>
        )}
        {dialog === 'settings' && <Settings onClose={onClose} />}
        {dialog === 'import' && <Importer {...{ source, onClose, choose }} />}
        {dialog === 'library' && <Library {...{ source, onClose, choose, importText }} />}
      </div>
    </VocabularyProvider>
  )
}

type WorkspaceProps = {
  source: ReturnType<typeof useSource>
  readerTab?: number
  settings: () => void
  library: () => void
  importText: () => void
  go: () => void
  ask: (quote?: string) => void
  page: Page
  navigate: (to: Page) => void
}

function Workspace({
  source,
  readerTab,
  settings,
  library,
  importText,
  go,
  ask,
  page,
  navigate,
}: WorkspaceProps) {
  const { words } = useVocabulary()
  const cards = useLiveQuery(() => db.cards.orderBy('due').toArray(), []) ?? []
  const grammar = useLiveQuery(() => db.grammar.orderBy('due').toArray(), []) ?? []
  const [, tick] = useState(0)
  const now = new Date()
  useEffect(() => {
    const timer = setInterval(() => tick(Date.now()), 10000)
    return () => clearInterval(timer)
  }, [])
  const wordPlan = schedule(cards, now)
  const grammarPlan = schedule(grammar, now)
  const wordCount = wordPlan.due.length
  const grammarCount = grammarPlan.due.length
  const newToday = page === 'grammar' ? grammarPlan.newToday : wordPlan.newToday
  const review = page === 'review' || page === 'grammar'
  return (
    <>
      <header>
        <div className="nav-inner">
          <button className="brand" onClick={go} title="NekoYomi">
            <img src="/neko.svg" alt="" />
            <span>
              Neko<b>Yomi</b>
            </span>
          </button>
          {!isReader && (
            <nav>
              <button aria-current={page === 'study'} onClick={go}>
                <Clapperboard />
                字幕学习
              </button>
              <button aria-current={page === 'words'} onClick={() => navigate('words')}>
                <BookMarked />
                单词本
              </button>
              <button aria-current={review} onClick={() => navigate('review')}>
                <GalleryVerticalEnd />
                复习{wordCount + grammarCount > 0 && <em>{wordCount + grammarCount}</em>}
              </button>
            </nav>
          )}
          <div className="row nav-actions right">
            {!isReader && (
              <button className="video-site bili soft" onClick={() => openVideo()} title="打开 B 站番剧">
                <BiliIcon />
                <span>B 站</span>
              </button>
            )}
            {!isReader && (
              <button
                className="video-site youtube soft"
                onClick={() => openVideo('https://www.youtube.com/')}
                title="打开 YouTube"
              >
                <YouTubeIcon />
                <span>YouTube</span>
              </button>
            )}
            <button className="open-chat" title="AI 对话" onClick={() => ask()}>
              <MessageCircle />
              <span>AI 对话</span>
            </button>
            <button className="icon" title="导入字幕" onClick={importText}>
              <Upload />
            </button>
            {!isReader && (
              <button className="icon" title="学习记录" onClick={library}>
                <History />
              </button>
            )}
            <button className="icon" title="设置" onClick={settings}>
              <Settings2 />
            </button>
            {readerTab != null && (
              <button className="icon" title="关闭阅读视图" onClick={() => void closeReader(readerTab)}>
                <X />
              </button>
            )}
          </div>
        </div>
      </header>
      {page === 'study' && (
        <Study
          key={source.lesson.id + '-' + source.tabId + '-' + source.busy}
          {...{ source, words, settings, library, importText, ask }}
        />
      )}
      {page === 'words' && <Vocabulary words={words} go={go} review={() => navigate('review')} />}
      {review && (
        <main className="narrow">
          <div className="row page-title spread">
            <h1>复习</h1>
            <span className="muted">待复习 {wordCount + grammarCount} 张</span>
          </div>
          <div className="deck-picker">
            <button aria-pressed={page === 'review'} onClick={() => navigate('review')}>
              <BookOpen />
              单词牌组 <b>{wordCount}</b>
            </button>
            <button aria-pressed={page === 'grammar'} onClick={() => navigate('grammar')}>
              <Languages />
              语法牌组 <b>{grammarCount}</b>
            </button>
          </div>
          {newToday > 0 && <p className="new-tomorrow">今天新增 {newToday} 张卡，明天开始复习</p>}
          {page === 'grammar' ? (
            <GrammarReview cards={grammar} plan={grammarPlan} now={now} go={() => ask()} />
          ) : (
            <Reviews words={words} cards={cards} plan={wordPlan} now={now} go={go} />
          )}
        </main>
      )}
    </>
  )
}

async function mount() {
  const embedded = window.top !== window
  if (embedded && !isReader) return
  const readerTab = embedded ? await getReaderTab().catch(() => undefined) : undefined
  if (embedded && readerTab == null) return
  createRoot(document.getElementById('root')!).render(<App readerTab={readerTab} />)
}
void mount()
