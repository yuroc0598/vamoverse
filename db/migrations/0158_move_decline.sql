-- Build 83 C: coach move/edit needs per-booking acceptance. Pending and
-- accepted ride the existing moved_at / move_answered_at columns (persisted,
-- no timeout, no revert; a re-move clears move_answered_at, invalidating
-- prior acceptance). This column marks the decline side: bookings cancelled
-- through bookings.declineChange, so counts can tell declined apart from
-- ordinary cancels. Never set for siblings or series mates.
ALTER TABLE bookings ADD COLUMN IF NOT EXISTS move_declined_at TIMESTAMPTZ NULL;
