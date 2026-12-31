CREATE TABLE IF NOT EXISTS presets (
  id TEXT PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  creator_handle TEXT NOT NULL,
  tiktok_url TEXT,
  source_am_url TEXT NOT NULL,
  source_name TEXT NOT NULL,
  aspect_ratio TEXT NOT NULL DEFAULT '9:16',
  photo_slot_count INTEGER NOT NULL DEFAULT 3,
  duration_ms INTEGER NOT NULL DEFAULT 0,
  scene_count INTEGER NOT NULL DEFAULT 1,
  has_audio INTEGER NOT NULL DEFAULT 1,
  cover_key TEXT NOT NULL,
  preview_key TEXT NOT NULL,
  like_count INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'published',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS preset_likes (
  preset_slug TEXT NOT NULL,
  voter_hash TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (preset_slug, voter_hash)
);

CREATE INDEX IF NOT EXISTS idx_presets_status_created ON presets(status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_presets_ratio_photos ON presets(status, aspect_ratio, photo_slot_count);
