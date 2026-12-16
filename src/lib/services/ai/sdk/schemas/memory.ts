/**
 * Memory Service Schemas
 *
 * Zod schemas for chapter analysis, summarization, and retrieval decisions.
 * The .describe() calls provide semantic guidance to LLMs via schema introspection.
 */

import * as z from 'zod'
import {
  CHAPTER_MEMORY_KINDS,
  type ChapterMemoryKind,
  type ChapterMemoryRecord,
} from '#lib/types/index.ts'
import { uniqueTerms } from '#lib/utils/text.ts'

export const chapterAnalysisSchema = z.object({
  shouldCreateChapter: z.boolean().describe('true if content forms a complete narrative arc'),
  optimalEndIndex: z.number().describe('Message index where chapter should end'),
  suggestedTitle: z.string().nullable().describe('Evocative chapter title (3-6 words)').optional(),
  keywords: z.array(z.string()).describe('Key terms for search'),
  characters: z.array(z.string()).describe('Character names mentioned'),
  locations: z.array(z.string()).describe('Location names mentioned'),
  plotThreads: z.array(z.string()).describe('Active plot threads or quests'),
  emotionalTone: z.string().describe('Overall emotional tone (tense, hopeful, mysterious, etc.)'),
  significantEvents: z.array(z.string()).describe('Major events that occurred'),
})

export type ChapterAnalysis = z.infer<typeof chapterAnalysisSchema>

export const chapterSummaryResultSchema = z.object({
  title: z.string().nullable().describe('Short evocative chapter title').optional(),
  summary: z
    .string()
    .describe('A summary of what happened, follow the verbosity instructions in prompt.'),
  keywords: z.array(z.string()).describe('Key words for search'),
  characters: z.array(z.string()).describe('Character names mentioned'),
  locations: z.array(z.string()).describe('Location names mentioned'),
  plotThreads: z.array(z.string()).describe('Active plot threads or quests'),
  emotionalTone: z.string().nullable().describe('Overall emotional tone').optional(),
})

export type ChapterSummaryResult = z.infer<typeof chapterSummaryResultSchema>

export const retrievalDecisionSchema = z.object({
  shouldRetrieve: z.boolean().describe('true if past chapters are relevant to current context'),
  relevantChapterIds: z.array(z.string()).describe('IDs of chapters relevant to current scene'),
  reasoning: z.string().describe('Brief explanation of relevance').optional(),
})

export type RetrievalDecision = z.infer<typeof retrievalDecisionSchema>

export const chapterTimelineSchema = z.object({
  years: z.number().int().min(0).describe('Full years elapsed during this chapter'),
  days: z.number().int().min(0).describe('Days elapsed, beyond full years'),
  hours: z.number().int().min(0).describe('Hours elapsed, beyond full days'),
  minutes: z.number().int().min(0).describe('Minutes elapsed, beyond full hours'),
})

export type ChapterTimelineEstimate = z.infer<typeof chapterTimelineSchema>

/**
 * `kind` is a plain string rather than an enum: a weak model that invents a seventh kind should
 * cost that record its label, not the whole window. `memoryRecords` maps it back.
 */
export const chapterMemoryExtractionSchema = z.object({
  records: z
    .array(
      z.object({
        kind: z.string().describe(`One of: ${CHAPTER_MEMORY_KINDS.join(', ')}`),
        text: z
          .string()
          .describe('One standalone sentence, past tense, with names instead of pronouns'),
        names: z
          .array(z.string())
          .describe(
            'Every character, place and object the sentence involves, as named in the text',
          ),
      }),
    )
    .describe('What a reader would need to remember from this passage later'),
})

/** Records as stored or returned, with anything unreadable dropped rather than thrown on. */
export function memoryRecords(raw: unknown): ChapterMemoryRecord[] {
  if (!Array.isArray(raw)) return []
  const out: ChapterMemoryRecord[] = []
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue
    const { kind, text, names } = item as Record<string, unknown>
    if (typeof text !== 'string' || !text.trim()) continue
    const key = typeof kind === 'string' ? kind.trim().toLowerCase() : ''
    out.push({
      kind: (CHAPTER_MEMORY_KINDS as readonly string[]).includes(key)
        ? (key as ChapterMemoryKind)
        : 'event',
      text: text.trim(),
      names: uniqueTerms(Array.isArray(names) ? names : []),
    })
  }
  return out
}
