from app.domains.payments.repo.core import PAYMENT_COLUMNS

PROVIDER_ROW_SQL = 'SELECT pr.stripe_account_id AS "accountId", u.email, u.id AS "userId", pr.payouts_disconnected AS "payoutsDisconnected" FROM providers pr JOIN users u ON u.id = pr.user_id WHERE pr.id = $1'

SET_PROVIDER_ACCOUNT_SQL = "UPDATE providers SET stripe_account_id = $2 WHERE id = $1 AND stripe_account_id IS NULL"

UNLINK_PROVIDER_ACCOUNT_SQL = "UPDATE providers SET charges_enabled = false, payouts_enabled = false, payouts_disconnected = true WHERE id = $1"

RELINK_PROVIDER_ACCOUNT_SQL = "UPDATE providers SET payouts_disconnected = false WHERE id = $1"

LOCK_PROVIDER_SQL = "SELECT id FROM providers WHERE id = $1 FOR UPDATE"

RECENT_PAYMENTS_SQL = f"""SELECT {PAYMENT_COLUMNS}, u.display_name AS "payerName" FROM payments p JOIN users u ON u.id = p.payer_user_id
     WHERE p.provider_id = $1 AND p.status <> 'pending' AND p.purpose <> 'card_setup' AND p.created_at > now() - make_interval(days => $2)
     ORDER BY p.created_at DESC, p.id DESC LIMIT 50"""

MY_PAYMENTS_SQL = f"""SELECT {PAYMENT_COLUMNS}, u.display_name AS "providerName" FROM payments p
     JOIN providers pr ON pr.id = p.provider_id JOIN users u ON u.id = pr.user_id
     WHERE p.payer_user_id = $1 AND p.status <> 'pending' AND p.purpose <> 'card_setup' ORDER BY p.created_at DESC, p.id DESC LIMIT 100"""

PLAYER_LINKS_SQL = """WITH t AS (
       SELECT 'b:' || b.id AS key, b.player_id FROM bookings b WHERE b.id = ANY($2)
       UNION ALL SELECT 'r:' || r.id, r.player_id FROM event_registrations r WHERE r.id = ANY($3)
       UNION ALL SELECT 'p:' || p.id, COALESCE(b.player_id, r.player_id) FROM payments p LEFT JOIN bookings b ON b.id = p.booking_id LEFT JOIN event_registrations r ON r.id = p.registration_id WHERE p.id = ANY($4))
     SELECT t.key, t.player_id AS "playerId", EXISTS (SELECT 1 FROM clients c WHERE c.provider_id = $1 AND c.player_id = t.player_id AND c.status = 'active') AS student FROM t"""
