-- Build 84 block-review RLS follow-up: 0166 created booking_payment_reviews
-- without RLS (same miss as 0149's evidence table, fixed in 0150).
-- Repo convention is bare ENABLE (service-role-only access, no policies).
ALTER TABLE booking_payment_reviews ENABLE ROW LEVEL SECURITY;
