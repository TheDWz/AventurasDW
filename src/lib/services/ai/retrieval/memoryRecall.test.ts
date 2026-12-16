import { describe, expect, it } from 'vitest'
import type {
  Chapter,
  ChapterMemoryRecord,
  ChapterMemoryWindow,
  StoryEntry,
} from '#lib/types/index.ts'
import { RECALL_SCAN_ENTRIES, recallMemories, type RecallInput } from './memoryRecall'

const chapter = (id: string, number: number, title: string | null = null): Chapter =>
  ({ id, number, title, startTime: null, endTime: null }) as Chapter

const rec = (text: string, names: string[], kind: ChapterMemoryRecord['kind'] = 'event') => ({
  kind,
  text,
  names,
})

const win = (chapterId: string, records: ChapterMemoryRecord[], windowIndex = 0) =>
  ({
    id: `${chapterId}-${windowIndex}`,
    storyId: 's1',
    chapterId,
    windowIndex,
    sourceHash: 'h',
    records,
    createdAt: 0,
  }) as ChapterMemoryWindow

const c1 = chapter('c1', 1, 'The Mill')
const c2 = chapter('c2', 2)

function input(overrides: Partial<RecallInput> = {}): RecallInput {
  return {
    chapters: [c1, c2],
    windows: [],
    userInput: '',
    recentText: '',
    sceneNames: [],
    entities: [],
    getChapterEntries: () => [],
    ...overrides,
  }
}

describe('recallMemories', () => {
  it('returns nothing when nothing matches', () => {
    const result = recallMemories(
      input({ windows: [win('c1', [rec('Mira hid the key.', ['Mira'])])], userInput: 'I wait.' }),
    )
    expect(result.block).toBe('')
    expect(result.records).toBe(0)
  })

  it('renders matched records under their chapter, oldest chapter first', () => {
    const result = recallMemories(
      input({
        windows: [
          win('c2', [rec('Joren lost the brass key in the river.', ['Joren', 'brass key'])]),
          win('c1', [rec('Mira gave Joren the brass key.', ['Mira', 'Joren', 'brass key'])]),
        ],
        userInput: 'I ask Joren about the brass key.',
      }),
    )
    expect(result.block).toMatch(/^\[RECALLED FROM EARLIER CHAPTERS\]/)
    expect(result.block.indexOf('Chapter 1: The Mill')).toBeLessThan(
      result.block.indexOf('Chapter 2'),
    )
    expect(result.block).toContain('- (event) Mira gave Joren the brass key.')
    expect(result.records).toBe(2)
  })

  it('ranks a rare name above the protagonist who is in every record', () => {
    const many = Array.from({ length: 8 }, (_, i) => rec(`Kael walked ${i}.`, ['Kael']))
    const result = recallMemories(
      input({
        windows: [win('c1', [...many, rec('Kael met the Ferryman.', ['Kael', 'Ferryman'])])],
        userInput: 'Kael looks for the Ferryman.',
        wordBudget: 5,
      }),
    )
    expect(result.block).toContain('Kael met the Ferryman.')
    expect(result.records).toBe(1)
  })

  it('puts a record matching two things above one matching a single rarer thing', () => {
    const result = recallMemories(
      input({
        windows: [
          win('c1', [
            rec('Mira swore an oath at the shrine.', ['Mira', 'shrine'], 'promise'),
            rec('Mira laughed.', ['Mira']),
            rec('The Oracle spoke once.', ['Oracle']),
          ]),
        ],
        userInput: 'Mira and I go back to the shrine; the Oracle is there.',
        wordBudget: 7,
      }),
    )
    expect(result.block).toContain('Mira swore an oath at the shrine.')
    expect(result.block).not.toContain('The Oracle spoke once.')
  })

  it('ranks a named match above a record that shares only words of the action', () => {
    const filler = Array.from({ length: 10 }, (_, i) => rec(`Mira rested ${i}.`, ['Mira']))
    const result = recallMemories(
      input({
        windows: [
          win('c1', [
            ...filler,
            rec('Kael quietly searched the cellar carefully.', ['Kael']),
            rec('The Ferryman waited.', ['Ferryman']),
          ]),
        ],
        userInput: 'I quietly and carefully look for the Ferryman.',
        wordBudget: 6,
      }),
    )
    expect(result.block).toContain('The Ferryman waited.')
    expect(result.block).not.toContain('Kael quietly searched')
  })

  it('ranks a direct match above a record reached only at one remove', () => {
    const result = recallMemories(
      input({
        windows: [
          win('c1', [
            rec('Joren buried the ledger under the old oak.', ['Joren', 'ledger', 'old oak']),
            rec('The ledger was hidden in the old oak.', ['ledger', 'old oak']),
            rec('Joren sang.', ['Joren']),
          ]),
        ],
        userInput: 'I find Joren.',
        wordBudget: 10,
      }),
    )
    expect(result.block).toContain('Joren sang.')
    expect(result.block).not.toContain('The ledger was hidden')
  })

  it("matches a record's old name through the lorebook's aliases", () => {
    const result = recallMemories(
      input({
        windows: [win('c1', [rec('The hooded stranger paid in silver.', ['hooded stranger'])])],
        userInput: 'I confront Maren.',
        entities: [{ name: 'Maren', aliases: ['hooded stranger'] }],
      }),
    )
    expect(result.block).toContain('The hooded stranger paid in silver.')
  })

  it('reaches records about what a matched record names, at one remove', () => {
    const result = recallMemories(
      input({
        windows: [
          win('c1', [
            rec('Joren buried the ledger under the old oak.', ['Joren', 'ledger', 'old oak']),
            rec('The old oak was struck by lightning.', ['old oak']),
            rec('The river froze.', ['river']),
          ]),
        ],
        userInput: 'Where did Joren put it?',
      }),
    )
    expect(result.block).toContain('The old oak was struck by lightning.')
    expect(result.block).not.toContain('The river froze.')
  })

  it('ignores records of chapters off the current branch', () => {
    const result = recallMemories(
      input({
        chapters: [c1],
        windows: [win('other-branch', [rec('Joren died.', ['Joren'])])],
        userInput: 'Joren?',
      }),
    )
    expect(result.block).toBe('')
  })

  it('caps how much of the block one chapter can take', () => {
    const names = Array.from({ length: 10 }, (_, i) => `Thing${i}`)
    const records = names.map((name) => rec(`Joren found ${name}.`, [name]))
    const result = recallMemories(
      input({ windows: [win('c1', records)], userInput: names.join(' '), wordBudget: 1000 }),
    )
    expect(result.records).toBe(6)
  })

  it('caps how much of the block one entity can take', () => {
    const records = Array.from({ length: 10 }, (_, i) => rec(`Joren did thing ${i}.`, ['Joren']))
    const result = recallMemories(
      input({ windows: [win('c1', records)], userInput: 'Joren', wordBudget: 1000 }),
    )
    expect(result.records).toBe(4)
  })

  it('searches the text of chapters with no records yet, and only those', () => {
    const entries: Record<string, StoryEntry[]> = {
      c1: [
        {
          id: 'e1',
          type: 'narration',
          content: 'Joren counted the coins.\n\nJoren hid the coins under the floor.',
        } as StoryEntry,
      ],
      c2: [{ id: 'e2', type: 'narration', content: 'Joren slept.' } as StoryEntry],
    }
    const read: string[] = []
    const result = recallMemories(
      input({
        windows: [win('c2', [rec('Joren slept badly.', ['Joren'])])],
        userInput: 'Joren',
        getChapterEntries: (c) => {
          read.push(c.id)
          return entries[c.id]
        },
      }),
    )
    expect(read).toEqual(['c1'])
    expect(result.unindexedChapters).toBe(1)
    expect(result.passages).toBe(2)
    expect(result.block).toContain('(excerpt) Joren counted the coins.')
  })

  it("does not let the protagonist's two-name records push out a rarer name", () => {
    const filler = Array.from({ length: 30 }, (_, i) => rec(`Kael slept ${i}.`, ['Kael']))
    const docks = Array.from({ length: 10 }, (_, i) =>
      rec(`Kael at the docks ${i}.`, ['Kael', 'docks']),
    )
    const result = recallMemories(
      input({
        windows: [
          win('c1', [...filler, ...docks, rec('The Ferryman demanded silver.', ['Ferryman'])]),
        ],
        userInput: 'I ask the Ferryman about the toll.',
        recentText: 'Kael stands on the docks.',
        wordBudget: 7,
      }),
    )
    expect(result.block).toContain('The Ferryman demanded silver.')
    expect(result.block).not.toContain('Kael at the docks')
  })

  it('does not let the protagonist carry a record past the cap of the name it is about', () => {
    const chapters = Array.from({ length: 40 }, (_, i) => chapter(`k${i}`, i + 1))
    const records = [
      ...Array.from({ length: 30 }, (_, i) => rec(`Kael slept ${i}.`, ['Kael'])),
      ...Array.from({ length: 3 }, (_, i) =>
        rec(`Kael fished at the docks ${i}.`, ['Kael', 'docks']),
      ),
      ...Array.from({ length: 4 }, (_, i) =>
        rec(`The Ferryman waited at the docks ${i}.`, ['Ferryman', 'docks']),
      ),
    ]
    const result = recallMemories(
      input({
        chapters,
        windows: records.map((r, i) => win(`k${i}`, [r])),
        userInput: 'Kael goes to the docks to meet the Ferryman.',
        wordBudget: 1000,
      }),
    )
    expect(result.block.match(/The Ferryman waited/g)).toHaveLength(4)
    expect(result.block).not.toContain('Kael fished')
  })

  it('leaves out excerpts that name only the protagonist', () => {
    const entries: Record<string, StoryEntry[]> = {
      c1: [
        { id: 'e1', type: 'narration', content: 'The amulet lay under the altar.' } as StoryEntry,
      ],
      c2: Array.from(
        { length: 10 },
        (_, i) =>
          ({ id: `e2-${i}`, type: 'narration', content: `Kael walked on ${i}.` }) as StoryEntry,
      ),
    }
    const result = recallMemories(
      input({
        sceneNames: ['Kael', 'amulet'],
        userInput: 'I look for the amulet.',
        getChapterEntries: (c) => entries[c.id],
        wordBudget: 20,
      }),
    )
    expect(result.block).toContain('(excerpt) The amulet lay under the altar.')
    expect(result.block).not.toContain('Kael walked')
  })

  it('searches a bounded number of unindexed entries, newest chapters first', () => {
    const chapters = Array.from({ length: 50 }, (_, i) => chapter(`u${i}`, i + 1))
    const read: string[] = []
    recallMemories(
      input({
        chapters,
        userInput: 'Joren',
        sceneNames: ['Joren'],
        getChapterEntries: (c) => {
          read.push(c.id)
          return Array.from(
            { length: 10 },
            (_, i) => ({ id: `${c.id}-${i}`, type: 'narration', content: 'Joren.' }) as StoryEntry,
          )
        },
      }),
    )
    expect(read).toHaveLength(RECALL_SCAN_ENTRIES / 10)
    expect(read[0]).toBe('u49')
  })
})
