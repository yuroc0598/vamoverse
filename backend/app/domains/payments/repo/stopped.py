from app.domains.payments.repo.core import PAYMENT_COLUMNS

TARGET_COL = {
    "booking": "booking_id",
    "registration": "registration_id",
    "order": "order_id",
    "purchase": "package_purchase_id",
}


def stopped_payment_sql(kind: str) -> str:
    col = TARGET_COL[kind]
    return (
        f'SELECT {PAYMENT_COLUMNS}, p.updated_at AS "updatedAt" FROM payments p '
        f"WHERE p.{col} = $1 AND p.status <> 'succeeded' AND p.quote_outcome IS NOT NULL "
        "AND (p.quote_outcome->>'ok')::bool IS DISTINCT FROM true "
        f"AND NOT EXISTS (SELECT 1 FROM payments s WHERE s.{col} = $1 AND s.status = 'succeeded' AND s.updated_at > p.updated_at) "
        "ORDER BY p.updated_at DESC LIMIT 1"
    )


BOOKING_STOP_CONTEXT = (
    'SELECT o.timezone AS "zone", u.display_name AS "provider" FROM bookings b '
    "JOIN offerings o ON o.id = b.offering_id JOIN providers pr ON pr.id = b.provider_id JOIN users u ON u.id = pr.user_id "
    "WHERE b.id = $1"
)

REGISTRATION_STOP_CONTEXT = (
    'SELECT e.timezone AS "zone", u.display_name AS "provider" FROM event_registrations r '
    "JOIN events e ON e.id = r.event_id JOIN providers pr ON pr.id = e.creator_provider_id JOIN users u ON u.id = pr.user_id "
    "WHERE r.id = $1"
)
