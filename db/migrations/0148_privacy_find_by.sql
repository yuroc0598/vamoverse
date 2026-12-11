ALTER TABLE users
  ADD COLUMN find_by_phone text NOT NULL DEFAULT 'everyone' CHECK (find_by_phone IN ('everyone','connections','none')),
  ADD COLUMN find_by_email text NOT NULL DEFAULT 'everyone' CHECK (find_by_email IN ('everyone','connections','none'));
UPDATE users SET find_by_phone = find_visibility, find_by_email = find_visibility;
UPDATE users SET find_by_phone = 'none', find_by_email = 'none'
  WHERE adult_confirmed_at IS NULL;
