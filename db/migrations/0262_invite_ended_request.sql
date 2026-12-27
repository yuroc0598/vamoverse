DO $$
BEGIN
  IF to_regclass('public.lesson_requests') IS NOT NULL THEN
    ALTER TABLE lesson_requests DROP CONSTRAINT IF EXISTS lesson_requests_status_check;
    ALTER TABLE lesson_requests ADD CONSTRAINT lesson_requests_status_check CHECK (status IN (
      'requested','waitlisted','invited','accepted','declined','withdrawn','expired','removed','ended'));
  END IF;
END $$;
