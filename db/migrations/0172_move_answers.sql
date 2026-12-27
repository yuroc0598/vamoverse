CREATE TABLE move_answers (
  change_id       text NOT NULL REFERENCES move_changes(id) ON DELETE CASCADE,
  player_id       text NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  family_user_id  text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  answer          text NOT NULL DEFAULT 'pending' CHECK (answer IN ('pending', 'yes', 'no', 'told', 'seen')),
  answered_at     timestamptz,
  back_total_cents integer CHECK (back_total_cents IS NULL OR back_total_cents >= 0),
  back_json       text,
  PRIMARY KEY (change_id, player_id)
);
CREATE INDEX move_answers_family_idx ON move_answers (family_user_id, change_id);
ALTER TABLE move_answers ENABLE ROW LEVEL SECURITY;
