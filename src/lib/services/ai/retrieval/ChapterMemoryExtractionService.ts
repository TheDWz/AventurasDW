import type { Chapter, ChapterMemoryRecord, StoryEntry } from '#lib/types/index.ts'
import { BaseAIService } from '../BaseAIService'
import { ContextBuilder } from '#lib/services/context/index.ts'
import { chapterMemoryExtractionSchema, memoryRecords } from '../sdk/schemas/memory'
import { memoryWindowText } from './memoryWindows'

/** Reads one window of a chapter and returns what is worth remembering from it. */
export class ChapterMemoryExtractionService extends BaseAIService {
  async extract(
    storyId: string,
    chapter: Chapter,
    entries: StoryEntry[],
    signal?: AbortSignal,
    activityParentId?: string,
  ): Promise<ChapterMemoryRecord[]> {
    const ctx = await ContextBuilder.forPack(storyId)
    ctx.add({
      chapterNumber: chapter.number,
      chapterTitle: chapter.title ?? '',
      passage: memoryWindowText(entries),
    })
    const { system, user: prompt } = await ctx.render('chapter-memory-extraction')
    const result = await this.generate(
      chapterMemoryExtractionSchema,
      system,
      prompt,
      'chapter-memory-extraction',
      activityParentId,
      signal,
      { rejectCutOff: true },
    )
    return memoryRecords(result.records)
  }
}
