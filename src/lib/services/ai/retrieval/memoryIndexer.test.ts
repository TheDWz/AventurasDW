import { describe, expect, it, vi } from 'vitest'
import type { Chapter, ChapterMemoryWindow, StoryEntry } from '#lib/types/index.ts'
import { indexChapterMemories, type MemoryIndexerDeps } from './memoryIndexer'

const entry = (id: string): StoryEntry =>
  ({ id, type: 'narration', content: id, metadata: { tokenCount: 10 } }) as StoryEntry

const chapters = [{ id: 'c1', number: 1 } as Chapter, { id: 'c2', number: 2 } as Chapter]
const read = (c: Chapter) => [entry(`${c.id}-a`)]
const record = { kind: 'event' as const, text: 'Mira hid the key.', names: ['Mira'] }

function deps(overrides: Partial<MemoryIndexerDeps> = {}) {
  const saved: ChapterMemoryWindow[] = []
  const d: MemoryIndexerDeps = {
    loadWindows: async () => [],
    putWindow: async (w) => {
      saved.push(w)
      return true
    },
    deleteWindows: async () => {},
    extract: async () => [record],
    ...overrides,
  }
  return { d, saved }
}

describe('indexChapterMemories', () => {
  it('extracts every owed window and reports chapters as they complete', async () => {
    const progress: number[] = []
    const { d, saved } = deps({ onProgress: (p) => progress.push(p.indexedChapters) })

    const result = await indexChapterMemories(
      { storyId: 's1', chapters, getChapterEntries: read, signal: new AbortController().signal },
      d,
    )

    expect(result).toEqual({ extracted: 2, failed: 0 })
    expect(saved.map((w) => w.chapterId)).toEqual(['c2', 'c1'])
    expect(saved[0].records).toEqual([record])
    expect(progress).toEqual([0, 1, 2])
  })

  it('leaves a failed window for the next pass and carries on with the rest', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {})
    const { d, saved } = deps({
      extract: async (_s, chapter) => {
        if (chapter.id === 'c2') throw new Error('provider down')
        return [record]
      },
    })

    const result = await indexChapterMemories(
      { storyId: 's1', chapters, getChapterEntries: read, signal: new AbortController().signal },
      d,
    )

    expect(result).toEqual({ extracted: 1, failed: 1 })
    expect(saved.map((w) => w.chapterId)).toEqual(['c1'])
  })

  it('puts a window that failed before behind the rest, and gives up on it after three tries', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {})
    const failures = new Map<string, number>()
    let order: string[] = []
    const { d } = deps({
      extract: async (_s, chapter) => {
        order.push(chapter.id)
        if (chapter.id === 'c2') throw new Error('always fails')
        return [record]
      },
    })
    const pass = () =>
      indexChapterMemories(
        {
          storyId: 's1',
          chapters,
          getChapterEntries: read,
          signal: new AbortController().signal,
          failures,
        },
        d,
      )

    await pass()
    expect(order).toEqual(['c2', 'c1'])

    order = []
    await pass()
    expect(order).toEqual(['c1', 'c2'])

    await pass()
    order = []
    await pass()
    expect(order).toEqual(['c1'])
  })

  it('stops at an abort without storing the window in flight', async () => {
    const controller = new AbortController()
    const { d, saved } = deps({
      extract: async () => {
        controller.abort()
        return [record]
      },
    })

    await indexChapterMemories(
      { storyId: 's1', chapters, getChapterEntries: read, signal: controller.signal },
      d,
    )

    expect(saved).toEqual([])
  })

  it('deletes windows past the end of a chapter that got shorter', async () => {
    const deleteWindows = vi.fn(async () => {})
    const stale = {
      id: 'w',
      storyId: 's1',
      chapterId: 'c1',
      windowIndex: 3,
      sourceHash: 'x',
      records: [],
      createdAt: 0,
    }
    const { d } = deps({ loadWindows: async () => [stale], deleteWindows })

    await indexChapterMemories(
      { storyId: 's1', chapters, getChapterEntries: read, signal: new AbortController().signal },
      d,
    )

    expect(deleteWindows).toHaveBeenCalledWith('c1', 1)
  })
})
