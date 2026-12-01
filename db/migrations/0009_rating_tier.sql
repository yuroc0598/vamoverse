ALTER TABLE players ADD COLUMN tier text CHECK (tier IN (
  'red_ball', 'orange_ball', 'green_ball', 'new', 'beginner', 'advanced_beginner', 'intermediate', 'advanced'));
ALTER TABLE players ADD CONSTRAINT players_colour_tier_juniors
  CHECK (tier IS NULL OR tier NOT IN ('red_ball', 'orange_ball', 'green_ball') OR guardian_user_id IS NOT NULL);

ALTER TABLE users ADD COLUMN plays_tennis boolean;

ALTER TABLE offerings ADD COLUMN level_tiers text[] CHECK (level_tiers <@ ARRAY[
  'red_ball', 'orange_ball', 'green_ball', 'new', 'beginner', 'advanced_beginner', 'intermediate', 'advanced']);
