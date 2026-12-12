-- Privacy find-by, part 2: per-method Name and Username switches. Backfilled
-- from the overall switch so pre-6.6 rows behave identically; the overall
-- switch itself is untouched.
ALTER TABLE users
  ADD COLUMN name_searchable text NOT NULL DEFAULT 'everyone' CHECK (name_searchable IN ('everyone','connections','none')),
  ADD COLUMN find_by_username text NOT NULL DEFAULT 'everyone' CHECK (find_by_username IN ('everyone','connections','none'));
UPDATE users SET name_searchable = find_visibility, find_by_username = find_visibility;
UPDATE users SET name_searchable = 'none', find_by_username = 'none'
  WHERE adult_confirmed_at IS NULL;
