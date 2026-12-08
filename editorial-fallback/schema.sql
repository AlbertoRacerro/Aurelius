CREATE TABLE IF NOT EXISTS editorial_editions (
  edition_date TEXT PRIMARY KEY NOT NULL,
  edition_json TEXT NOT NULL CHECK (json_valid(edition_json))
);
