REFUNDABLE_PAYMENTS = (
    'SELECT id, amount_cents - refund_requested_cents AS refundable, amount_cents AS "amountCents",'
    ' processing_fee_cents - fee_refund_requested_cents AS "feeLeft" FROM payments\n'
    "     WHERE registration_id = $1 AND status IN ('succeeded','partially_refunded') AND amount_cents > refund_requested_cents ORDER BY created_at DESC, id DESC"
)

SETTLE_PRICE = "UPDATE event_registrations SET price_cents = $2, payment_status = $3, balance_due_cents = $4, paid_external_cents = paid_external_cents - $5, updated_at = now() WHERE id = $1"

MONEY_BACK_PAYER = "SELECT u.display_name AS name FROM event_registrations r JOIN users u ON u.id = r.booked_by_user_id WHERE r.id = $1"


REFUND_FIRST_DAY = """SELECT d.id, GREATEST(
    COALESCE(
      (SELECT md.old_starts_at FROM move_dates md JOIN move_changes c ON c.id = md.change_id
        WHERE md.day_id = d.id AND md.state = 'moved' AND c.applied_at > gone.created_at ORDER BY c.applied_at, c.id LIMIT 1),
      CASE WHEN d.moved_at > gone.created_at THEN d.moved_from_start END,
      d.starts_at),
    (SELECT max(md.old_starts_at) FROM move_dates md JOIN move_changes c ON c.id = md.change_id
      JOIN move_answers a ON a.change_id = c.id AND a.player_id = r.player_id
      WHERE md.day_id = d.id AND md.state = 'moved' AND c.applied_at >= r.created_at),
    CASE WHEN d.id = $4 THEN $5::timestamptz END) AS "startsAt"
  FROM event_registrations r JOIN event_days d ON d.event_id = r.event_id
  LEFT JOIN event_day_cancel_outcomes gone ON gone.registration_id = r.id AND gone.day_id = d.id AND NOT d.id = ANY($3::text[])
  WHERE r.id = $1 AND (d.id = $2 OR (d.status = 'scheduled' AND d.id = ANY($3::text[]))) ORDER BY 2, 1 LIMIT 1"""

REG_SCHEDULED_DAY_STARTS = (
    "SELECT id, starts_at AS \"startsAt\" FROM event_days WHERE event_id = $1 AND id = ANY($2::text[]) AND status = 'scheduled' ORDER BY starts_at, id"
)

REFUND_FIRST_UPDATE = "UPDATE event_registrations SET refund_first_day_id = $2, updated_at = now() WHERE id = $1"


def close_refund_update() -> str:
    return "UPDATE event_registrations SET status = 'cancelled', payment_status = $2, cancelled_at = now(), cancelled_by_user_id = $3,\n    hold_expires_at = NULL, offer_expires_at = NULL, updated_at = now() WHERE id = $1"
