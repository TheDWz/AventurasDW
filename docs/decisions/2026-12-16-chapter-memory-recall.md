---
summary:
  'In Recall mode, read each chapter once in the background into memory records, and recall them
  each turn by local matching, never by a model call; a chapter not read yet is searched as text,
  within a fixed bound.'
tags: [persistence, performance]
scope: [src/lib/services/ai/retrieval]
---

# Recall: chapter memory extracted at write time

## Context and Problem Statement

Static memory retrieval asked a model to plan questions and then had a second model read up to ~2.5
chapters of raw text to answer them, after Stage A and before the narrator, on every turn. On a slow
provider that put up to 30 seconds on every turn of a story with chapters, to re-read text that
never changes once a chapter is cut. How can memory reach the narrator without paying that on the
turn?

## Considered Options

- Static timeline fill (status quo), optionally prefetched while the player types
- Embeddings and vector search over chapter text
- Lexical search over raw chapter paragraphs at turn time
- Memory records extracted once per chapter, recalled by local matching ("Recall")

## Decision Outcome

Chosen option: "Memory records extracted once per chapter", as a third Retrieval Mode beside Static
and Agentic, because it moves the only model call off the turn without a dependency the app cannot
count on.

- **Extraction.** A chapter is cut into windows of about 5,000 tokens on entry boundaries
  (`memoryWindows.ts`), and one call per window (`chapter-memory-extraction`, service
  `memoryExtraction`) returns standalone, name-bearing records. Windows keep a weak model's reply
  short enough to be valid, and a failure costs one window.
- **Storage.** `chapter_memories` (migration 050): one row per window, keyed by chapter, holding its
  records and the hash of its entries' type and text. Ids stay out of the hash, because an import
  gives every entry a new one and the records it carried must still match. Not a column on
  `chapters`, because checkpoints copy every chapter into `chapters_snapshot`. A branch inherits its
  parent's chapter rows, so it inherits their records. Edits are not counted for sync: the rows are
  derived from counted entries. The story export carries them, so another device need not read the
  chapters again.
- **Staleness.** A window whose entries' hash differs from the stored one is read again; windows
  past a shortened chapter's end are deleted.
- **Scheduling** (`memoryIndexer.ts`, driven from `StoryView`). Only in Recall mode, only between
  turns: a turn aborts the pass, including its call in flight. Newest chapter first. A failed window
  waits for the next pass rather than being retried, behind every window that has not failed, and
  after three failures in one run of the app it waits for an edit to its text. The pass restarts
  only when a chapter's bounds, the branch or the mode changes, not on every story write.
- **Recall** (`memoryRecall.ts`). Runs in Stage A beside the Tier 3 passes, since it asks no model
  and needs no account of what they chose. Record names are matched against the action, recent text
  and scene names, through lorebook aliases at read time, weighted by rarity across the story's
  records so the protagonist does not flood the block; a record matching two names outranks one
  matching one. A name in more than a quarter of the records still scores but counts as no name
  matched, and cannot carry a record past the cap of the name it is about. Uncommon words of the
  action and a second pass, which reaches records about what the first pass's records name, add
  score but never count as a name matched. Capped per chapter and per entity, within a word budget.
  Chapters without records yet are searched as plain text, so a story still being indexed is not
  left without memory: the newest 200 of their entries, since the search is on the turn's path, with
  paragraphs weighted by rarity the same way and those naming only common names left out.

### Consequences

- Good, because a turn in Recall mode makes no memory model call, so its cost no longer depends on
  the provider's speed or the story's length.
- Good, because a chapter is paid for once, in the background, on a profile the user can point at a
  cheap model.
- Bad, because matching by names misses what is relevant without being named; Static and Agentic
  remain for that, and Recall is not the default until compared on real saves.
- Bad, because records are a model's reading of the chapter and persist; a wrong one stays until the
  chapter's entries change.
- Migration 050 adds a table that cannot be dropped once shipped.

## More Information

The other modes are unchanged: `context-injection.md` describes Static and Agentic.
