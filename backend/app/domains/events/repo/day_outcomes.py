RECORD_DAYS = (
    "INSERT INTO event_day_cancel_outcomes AS o (registration_id, day_id, cancelled_by, late, fee_cents, card_back_cents, outside_back_cents)"
    " SELECT $1, u.day_id, $2::text, u.late, u.fee, u.card, u.out"
    " FROM UNNEST($3::text[], $4::boolean[], $5::integer[], $6::integer[], $7::integer[])"
    " AS u(day_id, late, fee, card, out)"
    " ON CONFLICT (registration_id, day_id) DO UPDATE SET cancelled_by = EXCLUDED.cancelled_by, late = EXCLUDED.late,"
    " fee_cents = EXCLUDED.fee_cents, card_back_cents = EXCLUDED.card_back_cents,"
    " outside_back_cents = EXCLUDED.outside_back_cents, created_at = now()"
)
