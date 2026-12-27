UPDATE bookings b SET pay_method = NULL, card_timing = NULL, updated_at = now()
WHERE b.status = 'confirmed' AND b.payment_status = 'due'
AND b.pay_method = 'card' AND b.card_timing = 'at_booking'
AND NOT EXISTS (
  SELECT 1 FROM payments p WHERE p.booking_id = b.id AND p.status <> 'canceled'
);
