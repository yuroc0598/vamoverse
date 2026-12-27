from app.domains.events.repo import coverage as coverage_repo
from app.domains.events.repo.events import REG_SEAT_SQL

OPTION_TAKEN_EX_SELF = (
    f"SELECT count(*)::int AS n FROM event_registrations r WHERE r.option_id = $1 AND r.status IN {REG_SEAT_SQL}"
    " AND r.id <> $2 AND NOT ($3::boolean AND r.admitted_at IS NOT NULL)"
)

DAY_TAKEN_EX_SELF = (
    "SELECT count(*)::int AS n FROM event_registrations r JOIN event_options o ON o.id = r.option_id "
    f"WHERE r.event_id = $1 AND $2 = ANY({coverage_repo.reg_days_sql('r', 'o')}) AND r.status IN {REG_SEAT_SQL}"
    " AND r.id <> $3 AND NOT ($4::boolean AND r.admitted_at IS NOT NULL)"
)

OPTION_COVERAGE = 'SELECT capacity, day_ids AS "dayIds" FROM event_options WHERE id = $1'

SCHEDULED_DAYS = "SELECT id FROM event_days WHERE event_id = $1 AND status = 'scheduled'"
