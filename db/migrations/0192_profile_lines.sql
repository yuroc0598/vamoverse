CREATE TABLE profile_line_visibility (
  owner_user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  line          text NOT NULL CHECK (line IN ('aboutMe', 'city', 'rating', 'followCounts', 'prices', 'homeCourts', 'credentials', 'openClasses', 'family')),
  visible       boolean NOT NULL,
  updated_at    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (owner_user_id, line)
);

ALTER TABLE profile_line_visibility ENABLE ROW LEVEL SECURITY;

INSERT INTO profile_line_visibility (owner_user_id, line, visible)
SELECT user_id, 'credentials', show_credentials FROM providers
ON CONFLICT DO NOTHING;

INSERT INTO profile_line_visibility (owner_user_id, line, visible)
SELECT user_id, 'openClasses', show_upcoming FROM providers
ON CONFLICT DO NOTHING;
