DROP TABLE entries;
--> statement-breakpoint
CREATE TABLE region_questions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  question TEXT NOT NULL,
  answer TEXT NOT NULL,
  label TEXT NOT NULL,
  image_blob_key TEXT,
  created_at INTEGER NOT NULL
);
