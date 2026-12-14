import { useEffect, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { BookOpen, Check, ChevronRight, FileText, FolderOpen, LogIn, Upload, Volume2 } from 'lucide-react'
import { chatGptAccount, speak, stopSpeech, type ChatGptAccountState } from './native'
import { ModelSettings } from './ModelSettings'
import { align, fromVideo, parseCaptions, sample, type Lesson } from './lesson'
import { db } from './db'
import { BiliIcon, Loader, Modal, YouTubeIcon } from './ui'
import { isExtension, message, openVideo, type useSource } from './useSource'

type Close = { onClose: () => void }
type Props = Close & { source: ReturnType<typeof useSource>; choose: (lesson: Lesson) => void }

export function Settings({ onClose }: Close) {
  const [account, set] = useState<ChatGptAccountState>()
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const [testing, test] = useState(false)
  const [speechError, report] = useState('')
  async function action(type: 'status' | 'signIn' | 'signOut', clientId?: string) {
    setError('')
    setBusy(type === 'signIn' ? '请在授权页面完成登录…' : '正在检查连接…')
    try {
      set(await chatGptAccount(type, clientId))
    } catch (e) {
      setError(message(e))
    } finally {
      setBusy('')
    }
  }
  useEffect(() => {
    if (isExtension) void action('status')
    return () => stopSpeech()
  }, [])
  return (
    <Modal title="学习设置" onClose={onClose}>
      <section className="setting">
        <h3>ChatGPT 账号</h3>
        <p>
          提问会发送当前材料和最近的问答。制卡时还会发送已收藏的句型用于去重。查词和翻译只发送相关内容。JLPT
          等级为参考估计。
        </p>
        {isExtension ? (
          busy ? (
            <Loader>{busy}</Loader>
          ) : (
            <>
              {account?.notice && <p>{account.notice}</p>}
              {account?.connected ? (
                <div className="row spread full account-connection">
                  <span className="row">
                    <Check />
                    {account.email || '已连接'}
                  </span>
                  <button className="soft" onClick={() => action('signOut')}>
                    退出登录
                  </button>
                </div>
              ) : (
                <>
                  <button className="primary" onClick={() => action('signIn')}>
                    <LogIn />
                    Continue with ChatGPT
                  </button>
                  {account?.accounts.map((a) => (
                    <button key={a.clientId} className="soft" onClick={() => action('signIn', a.clientId)}>
                      {a.label}
                    </button>
                  ))}
                </>
              )}
              {error && <p className="error">{error}</p>}
            </>
          )
        ) : (
          <p className="notice">
            网页预览可体验示例课。请加载 Chrome 扩展以连接 ChatGPT 或读取 B 站和 YouTube 字幕。
          </p>
        )}
      </section>
      {!busy && account?.connected && <ModelSettings key={account.clientId} />}
      <section className="setting">
        <h3>微软日语发音</h3>
        <p>Nanami · 点日语句末的喇叭朗读原句。复习单词时自动朗读假名，单词发音失败时尝试系统语音。</p>
        <button
          className="soft"
          disabled={testing}
          onClick={async () => {
            test(true)
            report('')
            try {
              await speak('こんにちは')
            } catch (e) {
              report(message(e))
            } finally {
              test(false)
            }
          }}
        >
          <Volume2 />
          {testing ? '正在连接…' : '试听微软发音'}
        </button>
        {speechError && <p className="error">{speechError}</p>}
      </section>
      <section className="setting">
        <h3>看视频学日语</h3>
        <p>
          在 B 站或 YouTube 播放页点击工具栏的猫咪图标，再点「阅读视图」跟读和查词。B
          站番剧缺少日语轨时，会通过 GitHub 查询 AJATT 字幕库。
        </p>
        <div className="row" style={{ flexWrap: 'wrap' }}>
          <button
            className="bili soft"
            onClick={() => {
              openVideo()
              onClose()
            }}
          >
            <BiliIcon />
            打开 B 站番剧
          </button>
          <button
            className="youtube soft"
            onClick={() => {
              openVideo('https://www.youtube.com/')
              onClose()
            }}
          >
            <YouTubeIcon />
            打开 YouTube
          </button>
        </div>
      </section>
    </Modal>
  )
}

export function Importer({ onClose, source, choose }: Props) {
  const live = source.tabId != null ? source.lesson : undefined
  const [initialVideo] = useState(live?.id)
  const [attach, bind] = useState(!!live)
  const [title, name] = useState('')
  const [ja, japanese] = useState('')
  const [zh, chinese] = useState('')
  const [error, setError] = useState('')
  function upload(lang: 'ja' | 'zh') {
    return (
      <label className="soft upload">
        <FolderOpen />
        选择文件
        <input
          type="file"
          hidden
          accept=".srt,.vtt,.ass,.json,.bcc,.txt"
          onChange={async (e) => {
            const file = e.target.files?.[0]
            if (!file) return
            try {
              const content = await file.text()
              if (!title) name(file.name.replace(/\.[^.]+$/, ''))
              if (lang === 'ja') japanese(content)
              else chinese(content)
              setError('')
            } catch {
              setError('无法读取文件，请使用 UTF-8 编码的字幕。')
            }
          }}
        />
      </label>
    )
  }
  async function submit() {
    try {
      if (attach && initialVideo !== live?.id)
        throw new Error('当前视频已切换，请重新打开导入窗口或取消绑定。')
      const j = parseCaptions(ja),
        z = parseCaptions(zh)
      if (!j.length && !z.length) throw new Error('没读到有效的字幕内容。')
      const linked = attach ? live : undefined
      // Replacing only Chinese must keep the original ASR and the learner's
      // chosen Japanese edition, with timings aligned independently.
      if (linked?.proofread && linked.url && !j.length && z.length) {
        const next = fromVideo({ id: linked.id, title: linked.title, url: linked.url, ja: [], zh: z }, linked)
        await db.lessons.put(next)
        choose(next)
        return
      }
      const existingJa = linked?.lines
        .filter((l) => l.ja)
        .map((l) => ({ start: l.start, end: l.end, text: l.ja }))
      const jaTrack = j.length ? j : (existingJa ?? [])
      const zhTrack = z.length ? z : (linked?.chinese ?? [])
      const lines = align(jaTrack, zhTrack)
      const plain = !linked && !/^(?:\s*\{|Dialogue:)|-->/im.test(ja + '\n' + zh)
      const lesson: Lesson = {
        id: linked?.id ?? (plain ? 'article:' : '') + crypto.randomUUID(),
        title: linked?.title || title.trim() || (plain ? '我的文章' : '我的字幕'),
        source:
          !j.length && (linked?.source === 'translated' || linked?.source === 'whisper')
            ? linked.source
            : 'import',
        ...(!j.length && linked?.source === 'whisper' && { whisperMode: linked.whisperMode }),
        url: linked?.url,
        lines,
        chinese: zhTrack.length ? zhTrack : undefined,
        updated: Date.now(),
      }
      await db.lessons.put(lesson)
      choose(lesson)
    } catch (e) {
      setError(e instanceof SyntaxError ? '无法解析字幕 JSON，请检查文件内容。' : message(e))
    }
  }
  return (
    <Modal title="导入文章或字幕" onClose={onClose}>
      <p>可直接粘贴日语文章，每行一段。也支持 SRT、VTT、ASS 和 B 站字幕 JSON。</p>
      {live && (
        <label className="row">
          <input type="checkbox" checked={attach} onChange={(e) => bind(e.target.checked)} />
          绑定当前视频，替换对应语言的缓存字幕
        </label>
      )}
      {(!attach || !live) && (
        <input placeholder="标题（选填）" value={title} onChange={(e) => name(e.target.value)} />
      )}
      <section>
        <div className="row spread">
          <h3>日语原文</h3>
          {upload('ja')}
        </div>
        <textarea
          rows={5}
          value={ja}
          placeholder="粘贴日语文章、台词或选择文件"
          onChange={(e) => japanese(e.target.value)}
        />
      </section>
      <section>
        <div className="row spread">
          <h3>中文译文</h3>
          {upload('zh')}
        </div>
        <textarea
          rows={3}
          value={zh}
          placeholder="可选，按时间与日语对齐"
          onChange={(e) => chinese(e.target.value)}
        />
      </section>
      {error && <p className="error">{error}</p>}
      <button className="primary full" disabled={!(ja.trim() || zh.trim())} onClick={() => void submit()}>
        开始学习
      </button>
    </Modal>
  )
}

export function Library({ source, choose, onClose, importText }: Props & { importText: () => void }) {
  const recent = useLiveQuery(() => db.lessons.orderBy('updated').reverse().toArray(), []) ?? []
  return (
    <Modal title="学习记录" onClose={onClose}>
      <div className="row">
        <button className="soft" onClick={importText}>
          <Upload />
          导入文章或字幕
        </button>
        {source.live && (
          <button
            className="soft"
            onClick={() => {
              source.reload()
              onClose()
            }}
          >
            {source.lesson.id.startsWith('yt:') ? <YouTubeIcon /> : <BiliIcon />}
            读取当前视频
          </button>
        )}
      </div>
      <div className="library">
        {[...recent, sample].map((lesson) => (
          <button key={lesson.id} className="row" onClick={() => choose(lesson)}>
            {lesson.id.startsWith('yt:') ? (
              <YouTubeIcon />
            ) : lesson.url ? (
              <BiliIcon />
            ) : lesson.id === 'demo' ? (
              <BookOpen />
            ) : (
              <FileText />
            )}
            <span>
              {lesson.title}
              <small>
                {lesson.lines.length} 句 ·{' '}
                {lesson.id === 'demo' ? '示例课' : new Date(lesson.updated).toLocaleDateString()}
              </small>
            </span>
            {source.lesson.id === lesson.id ? (
              <Check className="right" />
            ) : (
              <ChevronRight className="right" />
            )}
          </button>
        ))}
      </div>
    </Modal>
  )
}
