import type { BiliVideo } from './bilibili'
import { db } from './db'
import { fromVideo, type Lesson } from './lesson'
import { retime } from './timing'

// The panel, the reader and a manual import can all update one video. A
// network request never owns changes that were made after it started.
export function saveVideo(video: BiliVideo, before: Lesson | undefined, signal: AbortSignal) {
  return db.transaction('rw', db.lessons, async () => {
    const current = await db.lessons.get(video.id)
    signal.throwIfAborted()
    if (current && current.updated !== before?.updated) return current
    const oldTranscript = current?.source === 'whisper'
    const saved = oldTranscript ? undefined : current
    const sameFile =
      saved?.community &&
      video.community &&
      saved.community.file === video.community.file &&
      saved.community.folder === video.community.folder
    // A refresh of the same file must not reset the learner's timing adjustment.
    const sameTrack =
      sameFile &&
      saved.lines.length === video.ja.length &&
      saved.lines.every(
        (line, i) =>
          line.ja === video.ja[i]!.text &&
          Math.abs(line.start - saved.community!.offset - video.ja[i]!.start) < 0.001 &&
          Math.abs(line.end - saved.community!.offset - video.ja[i]!.end) < 0.001,
      )
    let lesson = fromVideo(sameTrack ? { ...video, ja: [] } : video, saved)
    if (!lesson.lines.length) return lesson
    if (sameFile && !sameTrack && saved.community!.offset) lesson = retime(lesson, saved.community!.offset)
    if (oldTranscript) {
      // Keep manually corrected transcripts available in the library without
      // using speech recognition as an automatic caption source.
      await db.lessons.put({ ...current, id: 'archive:' + current.id, title: current.title + ' · 历史转写' })
    }
    signal.throwIfAborted()
    await db.lessons.put(lesson)
    return lesson
  })
}
