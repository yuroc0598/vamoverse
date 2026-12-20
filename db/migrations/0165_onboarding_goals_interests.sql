-- Build 84 role-based onboarding (CTO ruling): player goals + junior interests.
-- Idempotent (IF NOT EXISTS).
ALTER TABLE users ADD COLUMN IF NOT EXISTS goals text[] NULL;
ALTER TABLE players ADD COLUMN IF NOT EXISTS interests text[] NULL;
