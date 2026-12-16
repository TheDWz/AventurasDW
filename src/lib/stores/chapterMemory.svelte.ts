/**
 * Chapter Memory Store
 *
 * Runs Recall's indexing pass for the open story and holds its progress. The logic lives in
 * `#lib/services/ai/retrieval/memoryIndexer.ts`; this file wires it to the database, the model
 * call and a rune.
 */

import type { Chapter, StoryEntry } from '#lib/types/index.ts'
import { database } from '#lib/services/database.ts'
import {
  aiService,
  indexChapterMemories,
  type MemoryIndexProgress,
} from '#lib/services/ai/index.ts'

class ChapterMemoryStore {
  /** The open story's progress, or null when no pass has reported for it. */
  progress = $state<(MemoryIndexProgress & { storyId: string }) | null>(null)
  running = $state(false)

  private controller: AbortController | null = null
  /** Failed extraction attempts per window, for this run of the app. */
  private readonly failures = new Map<string, number>()

  /** Starts a pass for the story, ending any pass already running. */
  start(storyId: string, chapters: Chapter[], getChapterEntries: (c: Chapter) => StoryEntry[]) {
    this.stop()
    const controller = new AbortController()
    this.controller = controller
    if (this.progress?.storyId !== storyId) this.progress = null
    this.running = true

    void indexChapterMemories(
      { storyId, chapters, getChapterEntries, signal: controller.signal, failures: this.failures },
      {
        loadWindows: (id) => database.getChapterMemories(id),
        putWindow: (window) => database.putChapterMemoryWindow(window),
        deleteWindows: (chapterId, fromIndex) =>
          database.deleteChapterMemoryWindows(chapterId, fromIndex),
        extract: (id, chapter, entries, signal) =>
          aiService.extractChapterMemories(id, chapter, entries, signal),
        onProgress: (progress) => {
          if (this.controller === controller) this.progress = { storyId, ...progress }
        },
      },
    )
      .catch((error) => console.warn('[ChapterMemory] Indexing pass failed', error))
      .finally(() => {
        if (this.controller === controller) {
          this.controller = null
          this.running = false
        }
      })
  }

  /** Aborts the running pass, including its model call in flight. */
  stop() {
    this.controller?.abort()
    this.controller = null
    this.running = false
  }
}

export const chapterMemory = new ChapterMemoryStore()
