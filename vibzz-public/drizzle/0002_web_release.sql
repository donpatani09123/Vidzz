CREATE TABLE web_release (
  id INTEGER PRIMARY KEY CHECK(id=1),
  run INTEGER NOT NULL,
  revision TEXT NOT NULL,
  files TEXT NOT NULL
);
