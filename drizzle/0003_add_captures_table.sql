CREATE TABLE captures (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  label TEXT NOT NULL,
  note TEXT NOT NULL,
  image_blob_key TEXT,
  created_at INTEGER NOT NULL
);
