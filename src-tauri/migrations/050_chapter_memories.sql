CREATE TABLE IF NOT EXISTS chapter_memories (
    id TEXT PRIMARY KEY,
    story_id TEXT NOT NULL,
    chapter_id TEXT NOT NULL,
    window_index INTEGER NOT NULL,
    source_hash TEXT NOT NULL,
    records TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    UNIQUE (chapter_id, window_index),
    FOREIGN KEY (story_id) REFERENCES stories(id) ON DELETE CASCADE,
    FOREIGN KEY (chapter_id) REFERENCES chapters(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_chapter_memories_story ON chapter_memories(story_id);
