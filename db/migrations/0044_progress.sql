CREATE TABLE offering_focus (
  offering_id  text NOT NULL REFERENCES offerings(id) ON DELETE CASCADE,
  skill        text NOT NULL CHECK (skill IN ('forehand','backhand','serve','return','volley','footwork','strategy','mental')),
  PRIMARY KEY (offering_id, skill)
);

CREATE TABLE session_focus_set (
  session_id      text PRIMARY KEY REFERENCES sessions(id) ON DELETE CASCADE,
  set_by_user_id  text REFERENCES users(id) ON DELETE SET NULL,
  set_at          timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE session_focus (
  session_id  text NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  skill       text NOT NULL CHECK (skill IN ('forehand','backhand','serve','return','volley','footwork','strategy','mental')),
  PRIMARY KEY (session_id, skill)
);

CREATE TABLE event_day_focus (
  event_day_id  text NOT NULL REFERENCES event_days(id) ON DELETE CASCADE,
  skill         text NOT NULL CHECK (skill IN ('forehand','backhand','serve','return','volley','footwork','strategy','mental')),
  PRIMARY KEY (event_day_id, skill)
);

CREATE TABLE booking_skill_tags (
  booking_id        text NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
  skill             text NOT NULL CHECK (skill IN ('forehand','backhand','serve','return','volley','footwork','strategy','mental')),
  added_by_user_id  text REFERENCES users(id) ON DELETE SET NULL,
  created_at        timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (booking_id, skill)
);

CREATE TABLE skill_levels (
  id                  text PRIMARY KEY,
  player_id           text NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  skill               text NOT NULL CHECK (skill IN ('forehand','backhand','serve','return','volley','footwork','strategy','mental')),
  tier                smallint NOT NULL CHECK (tier BETWEEN 1 AND 5),
  set_by_provider_id  text REFERENCES providers(id) ON DELETE SET NULL,
  set_by_name         text NOT NULL,
  set_at              timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX skill_levels_player_idx ON skill_levels (player_id, skill, set_at DESC);

ALTER TABLE offering_focus ENABLE ROW LEVEL SECURITY;
ALTER TABLE session_focus_set ENABLE ROW LEVEL SECURITY;
ALTER TABLE session_focus ENABLE ROW LEVEL SECURITY;
ALTER TABLE event_day_focus ENABLE ROW LEVEL SECURITY;
ALTER TABLE booking_skill_tags ENABLE ROW LEVEL SECURITY;
ALTER TABLE skill_levels ENABLE ROW LEVEL SECURITY;
