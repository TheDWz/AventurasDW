/**
 * How a chapter is cut into the runs of entries Recall extracts memory records from, and how
 * the work still owed on a story is worked out. Plain TypeScript, no store or SDK imports.
 */

import type { Chapter, ChapterMemoryWindow, StoryEntry } from '#lib/types/index.ts'
import { countTokens } from '#lib/services/tokenizer.ts'
import { sha256Hex } from '#lib/utils/hash.ts'

/**
 * Tokens of story text one extraction call reads. Small enough that a weak model returns a
 * short, valid list instead of truncating one long one, and a failure costs one window rather
 * than the chapter.
 */
export const MEMORY_WINDOW_TOKENS = 5000

function entryTokens(entry: StoryEntry): number {
  return entry.metadata?.tokenCount ?? countTokens(entry.content)
}

/**
 * Consecutive runs of entries of at most `maxTokens` each, in order. An entry larger than the
 * budget gets a run of its own rather than being split.
 */
export function splitMemoryWindows(
  entries: StoryEntry[],
  maxTokens: number = MEMORY_WINDOW_TOKENS,
): StoryEntry[][] {
  const windows: StoryEntry[][] = []
  let current: StoryEntry[] = []
  let used = 0
  for (const entry of entries) {
    const tokens = entryTokens(entry)
    if (current.length > 0 && used + tokens > maxTokens) {
      windows.push(current)
      current = []
      used = 0
    }
    current.push(entry)
    used += tokens
  }
  if (current.length > 0) windows.push(current)
  return windows
}

/** The passage an extraction call reads. */
export function memoryWindowText(entries: StoryEntry[]): string {
  return entries
    .map((e) => `[${e.type === 'user_action' ? 'ACTION' : 'NARRATIVE'}]: ${e.content}`)
    .join('\n\n')
}

/**
 * Content only, never ids: an import gives every entry a new id, and records that arrived with
 * a synced story must still match the text they were read from.
 */
export async function memoryWindowHash(entries: StoryEntry[]): Promise<string> {
  const source = entries.map((e) => `${e.type}\n${e.content}`).join('\u0000')
  return sha256Hex(new TextEncoder().encode(source))
}

export interface PendingMemoryWindow {
  chapter: Chapter
  windowIndex: number
  entries: StoryEntry[]
  sourceHash: string
}

export interface MemoryWork {
  /** Windows with no stored records, or whose entries changed since; newest chapter first. */
  pending: PendingMemoryWindow[]
  /** Stored windows past a chapter's current end, to delete. */
  surplus: { chapterId: string; fromIndex: number }[]
  /** Windows the chapters have now, extracted or not. */
  total: number
}

/**
 * What a story still owes Recall. Newest chapter first: the recent past is what a turn is most
 * likely to need, and a long backfill is interrupted by every turn.
 */
export async function planMemoryWork(
  chapters: Chapter[],
  stored: ChapterMemoryWindow[],
  getChapterEntries: (chapter: Chapter) => StoryEntry[],
  maxTokens: number = MEMORY_WINDOW_TOKENS,
): Promise<MemoryWork> {
  const storedHash = new Map<string, string>()
  const storedCount = new Map<string, number>()
  for (const w of stored) {
    storedHash.set(`${w.chapterId}:${w.windowIndex}`, w.sourceHash)
    storedCount.set(w.chapterId, Math.max(storedCount.get(w.chapterId) ?? 0, w.windowIndex + 1))
  }

  const work: MemoryWork = { pending: [], surplus: [], total: 0 }
  for (const chapter of [...chapters].sort((a, b) => b.number - a.number)) {
    const entries = getChapterEntries(chapter)
    // A chapter whose entries cannot be placed has nothing to read; its stored records stay.
    if (entries.length === 0) continue

    const windows = splitMemoryWindows(entries, maxTokens)
    work.total += windows.length
    for (const [windowIndex, windowEntries] of windows.entries()) {
      const sourceHash = await memoryWindowHash(windowEntries)
      if (storedHash.get(`${chapter.id}:${windowIndex}`) === sourceHash) continue
      work.pending.push({ chapter, windowIndex, entries: windowEntries, sourceHash })
    }
    if ((storedCount.get(chapter.id) ?? 0) > windows.length) {
      work.surplus.push({ chapterId: chapter.id, fromIndex: windows.length })
    }
  }
  return work
}
