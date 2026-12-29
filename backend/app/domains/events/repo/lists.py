from app.domains.events.repo import coverage as coverage_repo
from app.domains.events.repo import events as events_repo


def hosting_rows_sql(*, scope: str, with_at: bool) -> str:
    ends = "d.ends_at > now()" if not with_at else "d.ends_at > COALESCE($3::timestamptz, now())"
    if scope == "drafts":
        where = "e.status = 'draft'"
    elif scope == "upcoming":
        where = f"e.status = 'published' AND EXISTS (SELECT 1 FROM event_days d WHERE d.event_id = e.id AND {ends})"
    else:
        where = (
            "(e.status IN ('cancelled','completed') OR "
            f"(e.status = 'published' AND NOT EXISTS (SELECT 1 FROM event_days d WHERE d.event_id = e.id AND {ends})))"
        )
    order = "DESC" if scope == "past" else "ASC"
    return (
        "SELECT e.id, h.role FROM events e JOIN event_hosts h ON h.event_id = e.id AND h.user_id = $1 AND h.status = 'accepted' "
        f"WHERE {where} AND ($2::text IS NULL OR e.kind = $2) "
        "ORDER BY (SELECT min(starts_at) FROM event_days d WHERE d.event_id = e.id) "
        f"{order} LIMIT 100"
    )


HOSTING_INVITES_SQL = (
    'SELECT e.id, h.invited_at AS "invitedAt", u.display_name AS "invitedBy" FROM events e'
    " JOIN event_hosts h ON h.event_id = e.id AND h.user_id = $1 AND h.status IN ('invited','pending_host_approval')"
    " LEFT JOIN users u ON u.id = h.invited_by_user_id"
    " WHERE e.status IN ('draft','published') AND ($2::text IS NULL OR e.kind = $2) ORDER BY h.invited_at DESC, e.id DESC"
)


EVENT_SCHEDULE_SQL = (
    'SELECT DISTINCT ON (d.id) e.id AS "eventId", d.id AS "dayId", e.kind, e.title, d.starts_at AS "startsAt", d.ends_at AS "endsAt", e.timezone, '
    "d.status, COALESCE(h.role, 'attendee') AS role, "
    "CASE WHEN h.role IS NOT NULL THEN "
    "(SELECT count(*) FROM event_registrations r2 JOIN event_options o2 ON o2.id = r2.option_id "
    f"WHERE o2.event_id = e.id AND d.id = ANY({coverage_repo.reg_days_sql('r2', 'o2')}) AND r2.status IN ('held','confirmed','offered','invited'))::int END AS \"seatsTaken\", "
    'COALESCE(dc.name, d.location_name, c.name, e.location_name) AS "locationName", d.plan, d.plan_skills AS "planSkills", d.plan_note AS "planNote" '
    "FROM event_days d JOIN events e ON e.id = d.event_id LEFT JOIN courts c ON c.id = e.court_id LEFT JOIN courts dc ON dc.id = d.court_id "
    "LEFT JOIN event_hosts h ON h.event_id = e.id AND h.user_id = $1 AND h.status = 'accepted' "
    "WHERE d.starts_at >= $2 AND d.starts_at < $3 AND e.status IN ('draft','published','completed','cancelled') "
    "AND (h.id IS NOT NULL OR EXISTS ( "
    "SELECT 1 FROM event_registrations r JOIN event_options o ON o.id = r.option_id LEFT JOIN players p ON p.id = r.player_id "
    f"WHERE r.event_id = e.id AND d.id = ANY({coverage_repo.reg_days_sql('r', 'o')}) AND r.status IN {events_repo.REG_OPEN_SQL} "
    "AND (r.booked_by_user_id = $1 OR p.user_id = $1 OR p.guardian_user_id = $1))) "
    "AND (e.status <> 'draft' OR h.id IS NOT NULL) "
    "ORDER BY d.id, d.starts_at"
)


MY_EVENT_REGS_SQL = (
    "SELECT r.event_id AS \"eventId\", bool_or(r.status IN ('held','confirmed')) AS \"signedUp\" FROM event_registrations r "
    "LEFT JOIN players p ON p.id = r.player_id "
    f"WHERE r.event_id = ANY($1::text[]) AND (r.status IN ('held','confirmed','waitlisted','offered') OR {coverage_repo.opened_spot_sql()}) "
    "AND (r.booked_by_user_id = $2 OR p.user_id = $2 OR p.guardian_user_id = $2) GROUP BY r.event_id"
)


MY_EVENT_INVITED_SQL = (
    'SELECT DISTINCT r.event_id AS "eventId" FROM event_registrations r LEFT JOIN players p ON p.id = r.player_id '
    f"WHERE r.event_id = ANY($1::text[]) AND r.status = 'invited' AND NOT {coverage_repo.opened_spot_sql()} AND r.offer_expires_at > now() "
    "AND (r.booked_by_user_id = $2 OR p.user_id = $2 OR p.guardian_user_id = $2)"
)


EVENT_CARDS_SQL = (
    "SELECT e.id FROM events e JOIN event_hosts h ON h.event_id = e.id AND h.status = 'accepted' JOIN providers pr ON pr.user_id = h.user_id "
    "WHERE pr.id = $1 AND e.status = 'published' AND EXISTS (SELECT 1 FROM event_days d WHERE d.event_id = e.id AND d.ends_at > $2::timestamptz) "
    "ORDER BY (SELECT min(starts_at) FROM event_days d WHERE d.event_id = e.id), e.id LIMIT 20"
)
