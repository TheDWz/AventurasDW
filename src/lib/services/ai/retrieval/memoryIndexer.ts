/**
 * Brings a story's Recall records up to date with its chapters: extracts the windows that have
 * none or whose entries changed, and drops windows past a chapter's end. Plain TypeScript; the
 * store supplies the database and the model call.
 */

import type {
  Chapter,
  ChapterMemoryRecord,
  ChapterMemoryWindow,
  StoryEntry,
} from '#lib/types/index.ts'
import { createLogger } from '#lib/log.ts'
import { planMemoryWork } from './memoryWindows'

const log = createLogger('MemoryIndexer')

export interface MemoryIndexProgress {
  indexedChapters: number
  totalChapters: number
}

export interface MemoryIndexerDeps {
  loadWindows: (storyId: string) => Promise<ChapterMemoryWindow[]>
  putWindow: (window: ChapterMemoryWindow) => Promise<boolean>
  deleteWindows: (chapterId: string, fromIndex: number) => Promise<void>
  extract: (
    storyId: string,
    chapter: Chapter,
    entries: StoryEntry[],
    signal: AbortSignal,
  ) => Promise<ChapterMemoryRecord[]>
  onProgress?: (progress: MemoryIndexProgress) => void
}

export interface MemoryIndexInput {
  storyId: string
  chapters: Chapter[]
  getChapterEntries: (chapter: Chapter) => StoryEntry[]
  signal: AbortSignal
  /**
   * Failed attempts per window, kept by the caller across passes. Keyed by content hash too, so
   * an edit to the window's entries gives it a fresh start.
   */
  failures?: Map<string, number>
}

/** Attempts a window gets before it is left alone until the app restarts or its text changes. */
export const MAX_WINDOW_ATTEMPTS = 3

function failureKey(item: { chapter: Chapter; windowIndex: number; sourceHash: string }): string {
  return `${item.chapter.id}:${item.windowIndex}:${item.sourceHash}`
}

export interface MemoryIndexResult {
  extracted: number
  failed: number
}

/**
 * One pass. A window that fails is left for the next pass rather than retried here, and goes
 * behind every window that has not failed: a pass is often cut short by the next turn, and one
 * window that always fails must not take every pass's only call.
 */
export async function indexChapterMemories(
  input: MemoryIndexInput,
  deps: MemoryIndexerDeps,
): Promise<MemoryIndexResult> {
  const { storyId, chapters, getChapterEntries, signal, failures = new Map() } = input
  const result: MemoryIndexResult = { extracted: 0, failed: 0 }

  const stored = await deps.loadWindows(storyId)
  const work = await planMemoryWork(chapters, stored, getChapterEntries)

  for (const { chapterId, fromIndex } of work.surplus) {
    await deps.deleteWindows(chapterId, fromIndex)
  }

  const owed = new Map<string, number>()
  for (const item of work.pending) {
    owed.set(item.chapter.id, (owed.get(item.chapter.id) ?? 0) + 1)
  }
  const report = () =>
    deps.onProgress?.({
      indexedChapters: chapters.length - owed.size,
      totalChapters: chapters.length,
    })
  report()

  const attempts = (item: (typeof work.pending)[number]) => failures.get(failureKey(item)) ?? 0
  const queue = work.pending
    .filter((item) => attempts(item) < MAX_WINDOW_ATTEMPTS)
    .sort((a, b) => attempts(a) - attempts(b))

  for (const item of queue) {
    if (signal.aborted) break
    try {
      const records = await deps.extract(storyId, item.chapter, item.entries, signal)
      if (signal.aborted) break
      const stored = await deps.putWindow({
        id: crypto.randomUUID(),
        storyId,
        chapterId: item.chapter.id,
        windowIndex: item.windowIndex,
        sourceHash: item.sourceHash,
        records,
        createdAt: Date.now(),
      })
      if (!stored) {
        result.failed++
        failures.set(failureKey(item), attempts(item) + 1)
        continue
      }
      result.extracted++
      const left = (owed.get(item.chapter.id) ?? 1) - 1
      if (left > 0) owed.set(item.chapter.id, left)
      else owed.delete(item.chapter.id)
      report()
    } catch (error) {
      if (signal.aborted) break
      result.failed++
      failures.set(failureKey(item), attempts(item) + 1)
      log('Window extraction failed; left for the next pass', {
        chapter: item.chapter.number,
        window: item.windowIndex,
        error,
      })
    }
  }

  return result
}
