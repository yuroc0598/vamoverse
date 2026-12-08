CREATE TABLE lesson_notes (
  session_id  text NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  player_id   text NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  provider_id text NOT NULL REFERENCES providers(id) ON DELETE CASCADE,
  note        text NOT NULL CHECK (char_length(note) BETWEEN 1 AND 2000),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (session_id, player_id)
);

CREATE INDEX lesson_notes_player_idx ON lesson_notes (player_id);

ALTER TABLE lesson_notes ENABLE ROW LEVEL SECURITY
