-- Delivery sweep claims push-pending rows too (notifications/dispatcher
-- deliverPending filters email/sms/push pending): widen the partial index
-- predicate to push_status. Same index name, no rows touched.
DROP INDEX IF EXISTS notifications_delivery_idx;
CREATE INDEX notifications_delivery_idx ON notifications (next_attempt_at)
  WHERE email_status = 'pending' OR sms_status = 'pending' OR push_status = 'pending';
