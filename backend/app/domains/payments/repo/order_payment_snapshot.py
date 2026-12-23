REGISTRATION_OUTSIDE_CENTS_SQL = """COALESCE(r.balance_due_cents, GREATEST(0, r.price_cents - r.paid_external_cents -
  (SELECT COALESCE(sum(p.amount_cents - p.refund_requested_cents), 0) FROM payments p
   WHERE p.registration_id = r.id AND p.status IN ('succeeded','partially_refunded','refunded'))::int))"""
