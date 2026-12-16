import { describe, expect, it } from 'vitest'
import type { Chapter, ChapterMemoryWindow, StoryEntry } from '#lib/types/index.ts'
import { memoryWindowHash, planMemoryWork, splitMemoryWindows } from './memoryWindows'

const entry = (id: string, tokens: number, content = `text of ${id}`): StoryEntry =>
  ({ id, type: 'narration', content, metadata: { tokenCount: tokens } }) as StoryEntry

const chapter = (id: string, number: number): Chapter => ({ id, number }) as Chapter

const stored = (
  chapterId: string,
  windowIndex: number,
  sourceHash: string,
): ChapterMemoryWindow => ({
  id: `${chapterId}-${windowIndex}`,
  storyId: 's1',
  chapterId,
  windowIndex,
  sourceHash,
  records: [],
  createdAt: 0,
})

describe('splitMemoryWindows', () => {
  it('cuts on entry boundaries at the budget', () => {
    const windows = splitMemoryWindows([entry('a', 40), entry('b', 40), entry('c', 40)], 100)
    expect(windows.map((w) => w.map((e) => e.id))).toEqual([['a', 'b'], ['c']])
  })

  it('gives an entry over the budget a window of its own instead of splitting it', () => {
    const windows = splitMemoryWindows([entry('a', 10), entry('big', 500), entry('c', 10)], 100)
    expect(windows.map((w) => w.map((e) => e.id))).toEqual([['a'], ['big'], ['c']])
  })
})

describe('memoryWindowHash', () => {
  it('ignores entry ids, which an import replaces', async () => {
    const original = await memoryWindowHash([entry('a', 10, 'Mira ran.')])
    expect(await memoryWindowHash([entry('imported-a', 10, 'Mira ran.')])).toBe(original)
    expect(await memoryWindowHash([entry('a', 10, 'Mira walked.')])).not.toBe(original)
  })
})

describe('planMemoryWork', () => {
  const entries: Record<string, StoryEntry[]> = {
    c1: [entry('a', 60), entry('b', 60)],
    c2: [entry('c', 60), entry('d', 60)],
  }
  const chapters = [chapter('c1', 1), chapter('c2', 2)]
  const read = (c: Chapter) => entries[c.id]

  it('owes every window of an unindexed story, newest chapter first', async () => {
    const work = await planMemoryWork(chapters, [], read, 100)
    expect(work.pending.map((p) => `${p.chapter.number}:${p.windowIndex}`)).toEqual([
      '2:0',
      '2:1',
      '1:0',
      '1:1',
    ])
    expect(work.total).toBe(4)
  })

  it('owes nothing for windows whose entries are unchanged', async () => {
    const done = [
      stored('c1', 0, await memoryWindowHash([entries.c1[0]])),
      stored('c1', 1, await memoryWindowHash([entries.c1[1]])),
    ]
    const work = await planMemoryWork(chapters, done, read, 100)
    expect(work.pending.every((p) => p.chapter.id === 'c2')).toBe(true)
  })

  it('owes a window again once an entry in it is edited', async () => {
    const done = [stored('c1', 0, await memoryWindowHash([entries.c1[0]]))]
    const edited: Record<string, StoryEntry[]> = {
      ...entries,
      c1: [entry('a', 60, 'rewritten'), entries.c1[1]],
    }
    const work = await planMemoryWork([chapters[0]], done, (c) => edited[c.id], 100)
    expect(work.pending.map((p) => p.windowIndex)).toEqual([0, 1])
  })

  it('reports stored windows past a chapter that got shorter', async () => {
    const done = [stored('c1', 0, 'x'), stored('c1', 1, 'y'), stored('c1', 2, 'z')]
    const work = await planMemoryWork([chapters[0]], done, read, 1000)
    expect(work.surplus).toEqual([{ chapterId: 'c1', fromIndex: 1 }])
  })

  it('leaves a chapter whose entries cannot be placed alone', async () => {
    const work = await planMemoryWork(chapters, [stored('c1', 0, 'x')], () => [], 100)
    expect(work).toEqual({ pending: [], surplus: [], total: 0 })
  })
})
