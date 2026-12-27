ALTER TABLE claim_checks ADD COLUMN IF NOT EXISTS back_unsure boolean NOT NULL DEFAULT false;

UPDATE claim_checks c SET claim_cents = r.sent_cents, method = r.sent_method, claimed_at = date_trunc('milliseconds', r.sent_at), back_cents = 0
FROM event_registrations r
WHERE r.id = c.registration_id AND c.answered_at IS NULL AND r.sent_cents > 0 AND r.sent_method IN ('venmo', 'zelle')
  AND date_trunc('milliseconds', r.sent_at) > c.claimed_at;

WITH asked AS (
  SELECT c.id, c.claim_cents AS claim, r.id AS reg, r.booked_by_user_id AS family, r.status, r.payment_status AS pay,
    COALESCE(r.balance_due_cents, r.price_cents) AS bill,
    (SELECT sum(o.amount_cents)::int FROM outside_receipts o WHERE o.registration_id = r.id AND o.created_at >= c.claimed_at AND o.amount_cents > 0
      AND NOT EXISTS (SELECT 1 FROM outside_receipts x WHERE x.reverses_id = o.id)) AS recorded
  FROM claim_checks c JOIN event_registrations r ON r.id = c.registration_id
  WHERE c.answered_at IS NULL
    AND NOT EXISTS (SELECT 1 FROM event_day_cancel_outcomes d WHERE d.registration_id = r.id)
), notices AS (
  SELECT a.id, n.dedupe_key LIKE 'event.day_cancelled:%' AS day, n.dedupe_key LIKE 'event.cancelled:%' AS called_off,
    replace(substring(n.body FROM 'will check that your \$([0-9]{1,3}(?:,[0-9]{3})*(?:\.[0-9]{2})?) arrived[.,]'), ',', '')::numeric * 100 AS said,
    replace(substring(n.body FROM ' arrived, then send \$([0-9]{1,3}(?:,[0-9]{3})*(?:\.[0-9]{2})?) back\.'), ',', '')::numeric * 100 AS back
  FROM asked a JOIN notifications n ON n.user_id = a.family
  WHERE a.status = 'cancelled' AND (n.dedupe_key LIKE 'event.day_cancelled:%:' || a.reg
    OR n.dedupe_key IN ('event.moved:' || a.reg, 'event.removed:' || a.reg, 'event.signup_cancelled:' || a.reg || ':family', 'event.cancelled:' || a.reg))
), closing AS (
  SELECT id, count(*) AS told, bool_and(called_off) AS called_off, max(said) AS said, COALESCE(max(back), 0) AS back FROM notices WHERE NOT day GROUP BY id
), last_step AS (
  SELECT c.id, c.told, c.called_off, c.said, c.back,
    c.said - COALESCE((SELECT sum(n.back) FROM notices n WHERE n.id = c.id AND n.day AND n.said = c.said), 0) AS open_then
  FROM closing c
), found AS (
  SELECT a.id, a.claim, a.status, CASE
    WHEN a.recorded < a.claim THEN a.claim - a.recorded
    WHEN a.claim < a.bill THEN NULL
    WHEN a.status IN ('confirmed', 'withdrawn') AND a.pay IN ('due', 'failed', 'waived', 'paid_external') THEN a.claim - a.bill
    WHEN a.status = 'confirmed' AND a.pay IN ('paid', 'partially_refunded') THEN a.claim
    WHEN a.status = 'cancelled' AND l.told = 1 AND l.open_then > 0 AND l.back <= l.open_then
      THEN a.claim - a.bill + floor(a.bill * round(100 * l.back / l.open_then) / 100 + 0.5)::int
    WHEN a.status = 'cancelled' AND l.said IS NULL AND a.recorded >= a.claim THEN 0
    WHEN a.status = 'cancelled' AND l.said IS NULL AND l.told = 1 AND l.called_off THEN a.claim
  END AS back
  FROM asked a LEFT JOIN last_step l ON l.id = a.id
), settled AS (
  SELECT c.id, f.status = 'cancelled' AND f.back IS NULL AS unsure,
    CASE WHEN f.status = 'cancelled' AND f.back IS NULL THEN 0 ELSE COALESCE(f.back, LEAST(c.back_cents, f.claim)) END AS back
  FROM claim_checks c JOIN found f ON f.id = c.id
)
UPDATE claim_checks c SET back_cents = s.back, back_unsure = s.unsure
FROM settled s WHERE s.id = c.id AND (c.back_cents, c.back_unsure) IS DISTINCT FROM (s.back, s.unsure);

UPDATE event_registrations r SET sent_back_cents = c.back_cents
FROM claim_checks c
WHERE c.registration_id = r.id AND c.answered_at IS NULL AND r.status IN ('confirmed', 'withdrawn') AND r.payment_status IN ('due', 'failed')
  AND date_trunc('milliseconds', r.sent_at) = c.claimed_at AND r.sent_cents = c.claim_cents
  AND c.claim_cents - c.back_cents = COALESCE(r.balance_due_cents, r.price_cents) AND r.sent_back_cents <> c.back_cents;

UPDATE event_registrations r SET sent_back_cents = r.sent_cents - COALESCE(r.balance_due_cents, r.price_cents)
WHERE r.status = 'confirmed' AND r.payment_status IN ('due', 'failed') AND r.sent_cents >= COALESCE(r.balance_due_cents, r.price_cents)
  AND r.sent_back_cents <> r.sent_cents - COALESCE(r.balance_due_cents, r.price_cents)
  AND r.sent_cents <= (SELECT sum(o.amount_cents) FROM outside_receipts o WHERE o.registration_id = r.id AND o.created_at >= date_trunc('milliseconds', r.sent_at))
  AND EXISTS (SELECT 1 FROM claim_checks c WHERE c.registration_id = r.id AND c.got AND c.claimed_at = date_trunc('milliseconds', r.sent_at))
  AND NOT EXISTS (SELECT 1 FROM claim_checks c WHERE c.registration_id = r.id AND c.answered_at IS NULL);

CREATE INDEX IF NOT EXISTS outside_receipts_registration ON outside_receipts (registration_id) WHERE registration_id IS NOT NULL;
