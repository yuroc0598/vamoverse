from app.domains.events.repo.coverage import LET_IN_LATE_SQL
from app.domains.events.repo.views import DAY_SEATS_SQL

BOOKINGS_BATCH = (
    'SELECT b.id, b.session_id AS "sessionId", b.provider_id AS "providerId", b.player_id AS "playerId", '
    'b.booked_by_user_id AS "bookedBy", b.status, b.price_cents AS "priceCents", b.offer_expires_at AS "offerExpiresAt", '
    'b.invite_end_reason AS "endReason", '
    'p.user_id AS "playerUserId", p.guardian_user_id AS "playerGuardianId", b.player_name AS "playerName" '
    "FROM bookings b JOIN players p ON p.id = b.player_id WHERE b.id = ANY($1)"
)


REGS_BATCH = (
    'SELECT r.id, r.event_id AS "eventId", r.option_id AS "optionId", r.provider_id AS "providerId", r.player_id AS "playerId", '
    'r.player_name AS "playerName", r.booked_by_user_id AS "bookedBy", r.status, r.price_cents AS "priceCents", '
    'r.invite_end_reason AS "endReason", '
    f'r.offer_expires_at AS "offerExpiresAt", r.waitlisted_at IS NOT NULL AS waited, {LET_IN_LATE_SQL} AS "letInLate", '
    'r.day_ids AS "regDayIds", u.display_name AS "providerName", '
    'pr.user_id AS "providerUserId", '
    'p.id AS "playerRowId", p.user_id AS "playerUserId", p.guardian_user_id AS "playerGuardianId", p.display_name AS "playerDisplayName", '
    'p.gender, p.birth_date::text AS "birthDate", p.birth_year AS "birthYear", p.utr_singles AS "utrSingles", '
    'p.utr_doubles AS "utrDoubles", p.ntrp, p.wtn, p.utr_profile_id AS "utrProfileId", p.tier '
    "FROM event_registrations r JOIN providers pr ON pr.id = r.provider_id JOIN users u ON u.id = pr.user_id "
    "LEFT JOIN players p ON p.id = r.player_id WHERE r.id = ANY($1)"
)


DAYS_BATCH = (
    'SELECT d.event_id AS "eventId", d.id, d.date::text AS date, d.starts_at AS "startsAt", d.ends_at AS "endsAt", '
    f'd.status, {DAY_SEATS_SQL} AS "seatsTaken" FROM event_days d WHERE d.event_id = ANY($1) ORDER BY d.event_id, d.date, d.id'
)


CONSENT_BATCH = "SELECT player_id FROM guardian_consents WHERE player_id = ANY($1) AND revoked_at IS NULL"


BLOCKED_BATCH = (
    "SELECT blocked FROM ("
    "SELECT blocked_user_id AS blocked FROM user_blocks WHERE blocker_user_id = $1 AND blocked_user_id = ANY($2) "
    "UNION ALL SELECT blocker_user_id FROM user_blocks WHERE blocked_user_id = $1 AND blocker_user_id = ANY($2) "
    "UNION ALL SELECT pb.user_id FROM provider_blocks pb JOIN providers pr ON pr.id = pb.provider_id "
    "WHERE pr.user_id = $1 AND pb.user_id = ANY($2) "
    "UNION ALL SELECT pr.user_id FROM provider_blocks pb JOIN providers pr ON pr.id = pb.provider_id "
    "WHERE pb.user_id = $1 AND pr.user_id = ANY($2)) t"
)
