CREATE TABLE move_changes (
  id               text PRIMARY KEY,
  kind             text NOT NULL CHECK (kind IN ('one_on_one', 'class')),
  asked_by         text NOT NULL CHECK (asked_by IN ('coach', 'player')),
  asked_by_user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  provider_id      text NOT NULL REFERENCES providers(id) ON DELETE CASCADE,
  state            text NOT NULL DEFAULT 'open' CHECK (state IN ('open', 'applied', 'ended', 'replaced')),
  applied_by       text CHECK (applied_by IN ('answers', 'move_now')),
  end_reason       text CHECK (end_reason IN ('kept', 'expired', 'declined', 'cancelled', 'blocked')),
  ended_by_user_id text REFERENCES users(id) ON DELETE SET NULL,
  replaced_by      text REFERENCES move_changes(id) ON DELETE SET NULL,
  supersedes       text REFERENCES move_changes(id) ON DELETE SET NULL,
  reason_key       text CHECK (reason_key IN ('court_availability', 'weather', 'sick', 'injury', 'work_school', 'other', 'new_time_doesnt_work', 'new_place_doesnt_work')),
  note             text CHECK (note IS NULL OR char_length(note) <= 120),
  if_declined      text CHECK (if_declined IN ('keep', 'cancel')),
  answer_by        timestamptz NOT NULL,
  coach_answer     text CHECK (coach_answer IN ('pending', 'yes', 'no')),
  seq              integer NOT NULL DEFAULT 1 CHECK (seq >= 1),
  roster_hash      text NOT NULL DEFAULT '',
  price_hash       text NOT NULL DEFAULT '',
  ended_at         timestamptz,
  applied_at       timestamptz,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX move_changes_provider_idx ON move_changes (provider_id, state);
CREATE INDEX move_changes_answer_by_idx ON move_changes (answer_by) WHERE state = 'open';
ALTER TABLE move_changes ENABLE ROW LEVEL SECURITY;
