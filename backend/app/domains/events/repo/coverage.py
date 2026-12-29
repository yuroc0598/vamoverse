def reg_days_sql(reg: str = "r", option: str = "o") -> str:
    return f"COALESCE({reg}.day_ids, {option}.day_ids)"


LET_IN_LATE_SQL = (
    "COALESCE(r.admitted_at >= (SELECT min(begins.starts_at) FROM event_days begins WHERE begins.event_id = r.event_id AND begins.status = 'scheduled'), false)"
)


OWED_SINCE_SQL = "COALESCE(r.owed_since, r.created_at)"


def opened_spot_sql(alias: str = "r") -> str:
    return f"({alias}.status = 'invited' AND {alias}.waitlisted_at IS NOT NULL)"
