/**
 * Recall's turn-time half: picks the memory records that matter to the scene and renders them
 * for the narrator. Synchronous and local -- no model call, no chapter read. Plain TypeScript.
 */

import type {
  Chapter,
  ChapterMemoryRecord,
  ChapterMemoryWindow,
  StoryEntry,
} from '#lib/types/index.ts'
import {
  entityNameMatches,
  findTextMatches,
  termKey,
  truncateAroundMatch,
} from '#lib/utils/text.ts'
import { formatTimeSpan } from '#lib/utils/storyTime.ts'

/** Entries of recent story text matched against, about the last three exchanges. */
export const RECALL_RECENT_ENTRIES = 6

/** Words of recalled material the narrator is given. */
export const RECALL_WORD_BUDGET = 600

/** Share of the budget plain-text passages may take, when some chapters are not indexed yet. */
const PASSAGE_SHARE = 0.4
const PASSAGE_WORDS = 90

/** No chapter or entity may fill the block on its own. */
const MAX_PER_CHAPTER = 6
const MAX_PER_ENTITY = 4

/** Records the second pass may take its names from. */
const SECOND_PASS_SEEDS = 5
const SECOND_PASS_WEIGHT = 0.5

/** A record matching what the player typed counts for more than one matching the scene. */
const ACTION_WEIGHT = 1.5
/**
 * Words of the action searched in record text are worth less than a name, and only rare ones
 * count: "through" or "around" in a record says nothing about it.
 */
const ACTION_WORD_WEIGHT = 0.5
const ACTION_WORD_MIN_LENGTH = 5
const ACTION_WORD_MAX_SHARE = 0.1
/** At most this much extra for the newest chapter over the oldest. */
const RECENCY_BONUS = 0.2

export interface RecallEntity {
  name: string
  aliases: readonly string[]
}

export interface RecallInput {
  chapters: Chapter[]
  windows: ChapterMemoryWindow[]
  userInput: string
  /** The recent story text, as the narrator will see it. */
  recentText: string
  /** What world state put in the scene this turn. */
  sceneNames: string[]
  /** Lorebook and world-state entities, so a record naming an alias matches the name. */
  entities: RecallEntity[]
  /** Read only for chapters with no records yet. */
  getChapterEntries: (chapter: Chapter) => StoryEntry[]
  wordBudget?: number
}

export interface RecallResult {
  /** The narrator's block, or '' when nothing matched. */
  block: string
  records: number
  passages: number
  /** Chapters searched as plain text because no records exist for them yet. */
  unindexedChapters: number
}

interface Candidate {
  chapter: Chapter
  record: ChapterMemoryRecord
  /** Window and position, to keep a chapter's records in story order. */
  order: number
  terms: Set<string>
  score: number
  /** Distinct scene names matched directly; two outrank any one. */
  hits: number
  groups: string[]
}

interface Passage {
  chapter: Chapter
  order: number
  text: string
  hits: number
}

function words(text: string): number {
  return text.split(/\s+/).filter(Boolean).length
}

/** termKey of every spelling of an entity -> the key of its name, for read-time aliasing. */
function aliasMap(entities: RecallEntity[]): Map<string, string> {
  const map = new Map<string, string>()
  for (const entity of entities) {
    const canonical = termKey(entity.name)
    if (!canonical) continue
    for (const spelling of [entity.name, ...entity.aliases]) {
      const key = termKey(spelling)
      if (key && !map.has(key)) map.set(key, canonical)
    }
  }
  return map
}

function actionWords(userInput: string): string[] {
  const seen = new Set<string>()
  for (const word of userInput.toLowerCase().match(/[\p{L}\p{N}'-]+/gu) ?? []) {
    if (word.length >= ACTION_WORD_MIN_LENGTH) seen.add(word)
  }
  return [...seen]
}

export function recallMemories(input: RecallInput): RecallResult {
  const budget = input.wordBudget ?? RECALL_WORD_BUDGET
  const aliases = aliasMap(input.entities)
  const spellingsOf = new Map<string, Set<string>>()
  for (const [spelling, canonical] of aliases) {
    if (!spellingsOf.has(canonical)) spellingsOf.set(canonical, new Set())
    spellingsOf.get(canonical)!.add(spelling)
  }

  // Branch filtering: windows of chapters off the current path are not this story's past.
  const chapterById = new Map(input.chapters.map((c) => [c.id, c]))
  const indexed = new Set<string>()
  const candidates: Candidate[] = []
  for (const window of input.windows) {
    const chapter = chapterById.get(window.chapterId)
    if (!chapter) continue
    indexed.add(chapter.id)
    window.records.forEach((record, i) => {
      const terms = new Set<string>()
      for (const name of record.names) {
        const key = termKey(name)
        if (key.length >= 2) terms.add(aliases.get(key) ?? key)
      }
      candidates.push({
        chapter,
        record,
        order: window.windowIndex * 1000 + i,
        terms,
        score: 0,
        hits: 0,
        groups: [],
      })
    })
  }

  const newest = Math.max(1, ...input.chapters.map((c) => c.number))
  const recency = (chapter: Chapter) => 1 + (RECENCY_BONUS * chapter.number) / newest

  // Rarity across the story's records: the protagonist is in most of them and says nothing.
  const df = new Map<string, number>()
  for (const c of candidates) for (const t of c.terms) df.set(t, (df.get(t) ?? 0) + 1)
  const idf = (count: number) => Math.log(1 + candidates.length / Math.max(1, count))

  // One haystack at a time, so `entityNameMatches` normalizes each once.
  const sceneHaystack = [input.userInput, input.recentText, ...input.sceneNames].join('\n')
  const matchesIn = (haystack: string, keys: Iterable<string>) => {
    const hit = new Set<string>()
    for (const key of keys) {
      const spellings = spellingsOf.get(key) ?? new Set([key])
      if ([...spellings].some((s) => entityNameMatches(s, haystack))) hit.add(key)
    }
    return hit
  }
  const inScene = matchesIn(sceneHaystack, df.keys())
  const inAction = matchesIn(input.userInput, inScene)

  const wordsOfAction = actionWords(input.userInput)
  const wordDf = new Map<string, number>()
  const recordHasWord = (c: Candidate, word: string) =>
    entityNameMatches(word, c.record.text.toLowerCase())
  const commonWord = Math.max(2, candidates.length * ACTION_WORD_MAX_SHARE)
  for (const word of wordsOfAction) {
    const count = candidates.filter((c) => recordHasWord(c, word)).length
    if (count > 0 && count <= commonWord) wordDf.set(word, count)
  }

  for (const c of candidates) {
    for (const t of c.terms) {
      if (!inScene.has(t)) continue
      c.score += idf(df.get(t)!) * (inAction.has(t) ? ACTION_WEIGHT : 1)
      c.hits++
      c.groups.push(t)
    }
    // Score only, never `hits`: a word is weaker evidence than a name, and a word of a name
    // the record already matched ("brass" in "brass key") is no evidence at all.
    const nameWords = new Set([...c.terms].flatMap((t) => t.split(' ')))
    for (const [word, count] of wordDf) {
      if (nameWords.has(word) || !recordHasWord(c, word)) continue
      c.score += idf(count) * ACTION_WORD_WEIGHT
    }
    c.score *= recency(c.chapter)
  }

  // Second pass: what the first pass found names things the scene does not, and those are
  // reached at one remove. Score only, so they rank below every direct match of two names.
  const seeds = new Set<string>()
  for (const c of rank(candidates.filter((c) => c.score > 0)).slice(0, SECOND_PASS_SEEDS)) {
    for (const t of c.terms) if (!inScene.has(t)) seeds.add(t)
  }
  for (const c of candidates) {
    if (c.score > 0) continue
    for (const t of c.terms) {
      if (!seeds.has(t)) continue
      c.score += idf(df.get(t)!) * SECOND_PASS_WEIGHT
      c.groups.push(t)
    }
    c.score *= recency(c.chapter)
  }

  const unindexed = input.chapters.filter((c) => !indexed.has(c.id))
  const passageBudget = unindexed.length > 0 ? Math.floor(budget * PASSAGE_SHARE) : 0
  const passages = findPassages(unindexed, [...inScene], spellingsOf, input, passageBudget)
  const passageWords = passages.reduce((n, p) => n + words(p.text), 0)

  const chosen: Candidate[] = []
  const perChapter = new Map<string, number>()
  const perEntity = new Map<string, number>()
  let used = passageWords
  for (const c of rank(candidates.filter((c) => c.score > 0))) {
    const cost = words(c.record.text)
    if (used + cost > budget) continue
    if ((perChapter.get(c.chapter.id) ?? 0) >= MAX_PER_CHAPTER) continue
    if (c.groups.length > 0 && c.groups.every((g) => (perEntity.get(g) ?? 0) >= MAX_PER_ENTITY))
      continue
    chosen.push(c)
    used += cost
    perChapter.set(c.chapter.id, (perChapter.get(c.chapter.id) ?? 0) + 1)
    for (const g of c.groups) perEntity.set(g, (perEntity.get(g) ?? 0) + 1)
  }

  return {
    block: renderRecall(chosen, passages),
    records: chosen.length,
    passages: passages.length,
    unindexedChapters: unindexed.length,
  }
}

function rank(candidates: Candidate[]): Candidate[] {
  return [...candidates].sort(
    (a, b) => Number(b.hits >= 2) - Number(a.hits >= 2) || b.score - a.score,
  )
}

/**
 * Plain-text excerpts from chapters that have no records yet, so a story that is still being
 * indexed is not left without memory. Searched for the scene's names only.
 */
function findPassages(
  chapters: Chapter[],
  sceneKeys: string[],
  spellingsOf: Map<string, Set<string>>,
  input: RecallInput,
  budget: number,
): Passage[] {
  if (budget <= 0 || chapters.length === 0) return []
  const queries = new Set<string>()
  for (const key of sceneKeys) for (const s of spellingsOf.get(key) ?? [key]) queries.add(s)
  // Names from the scene the lorebook knows, even ones no record mentions yet.
  for (const name of input.sceneNames) {
    const key = termKey(name)
    if (key) for (const s of spellingsOf.get(key) ?? [key]) queries.add(s)
  }
  if (queries.size === 0) return []

  const found: Passage[] = []
  for (const chapter of chapters) {
    input.getChapterEntries(chapter).forEach((entry, entryIndex) => {
      if (entry.type !== 'narration') return
      for (const query of queries) {
        for (const match of findTextMatches(entry.content, query, { wholeWord: true })) {
          const hits = [...queries].filter((q) =>
            entityNameMatches(q, match.excerpt.toLowerCase()),
          ).length
          found.push({
            chapter,
            order: entryIndex * 1000 + match.startParagraph,
            text: truncateAroundMatch(match.excerpt, query, PASSAGE_WORDS, { wholeWord: true }),
            hits,
          })
        }
      }
    })
  }

  // The same stretch of prose is found once per name in it; keep one copy.
  const unique = new Map<string, Passage>()
  for (const p of found) {
    const key = `${p.chapter.id}:${p.order}`
    const kept = unique.get(key)
    if (!kept || p.hits > kept.hits) unique.set(key, p)
  }

  const chosen: Passage[] = []
  let used = 0
  const sorted = [...unique.values()].sort(
    (a, b) => b.hits - a.hits || b.chapter.number - a.chapter.number,
  )
  for (const p of sorted) {
    const cost = words(p.text)
    if (used + cost > budget) continue
    chosen.push(p)
    used += cost
  }
  return chosen
}

/**
 * Chapters oldest first and each chapter in story order, so where two lines disagree the later
 * one is the one that happened last.
 */
function renderRecall(
  chosen: Pick<Candidate, 'chapter' | 'record' | 'order'>[],
  passages: Passage[],
): string {
  if (chosen.length === 0 && passages.length === 0) return ''
  const byChapter = new Map<
    string,
    { chapter: Chapter; lines: { order: number; text: string }[] }
  >()
  const add = (chapter: Chapter, order: number, text: string) => {
    if (!byChapter.has(chapter.id)) byChapter.set(chapter.id, { chapter, lines: [] })
    byChapter.get(chapter.id)!.lines.push({ order, text })
  }
  for (const c of chosen) add(c.chapter, c.order, `- (${c.record.kind}) ${c.record.text}`)
  for (const p of passages) add(p.chapter, p.order, `- (excerpt) ${p.text.replace(/\s+/g, ' ')}`)

  const sections = [...byChapter.values()]
    .sort((a, b) => a.chapter.number - b.chapter.number)
    .map(({ chapter, lines }) => {
      const span = formatTimeSpan(chapter.startTime, chapter.endTime)
      const header =
        `Chapter ${chapter.number}${chapter.title ? `: ${chapter.title}` : ''}` +
        (span ? ` (${span})` : '')
      return [header, ...lines.sort((a, b) => a.order - b.order).map((l) => l.text)].join('\n')
    })

  return [
    '[RECALLED FROM EARLIER CHAPTERS]',
    'What happened before, matched to the current scene. These are past events: a later chapter, or the current state above, may have changed them.',
    '',
    sections.join('\n\n'),
  ].join('\n')
}
