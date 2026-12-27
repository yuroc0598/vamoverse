from app.domains.bookings.repo.invites import ghost_exclude_sql
from app.domains.events.repo.coverage import reg_days_sql

PROVIDERS_SQL = """SELECT pr.id, pr.user_id AS "userId", pr.timezone, pr.slug, u.display_name AS "providerName",
       pr.offers_coaching AS "offersCoaching", pr.offers_hitting AS "offersHitting",
       pr.private_minutes AS "privateMinutes", pr.hitting_minutes AS "hittingMinutes", pr.rate_private_cents AS "ratePrivate",
       pr.rate_hitting_cents AS "rateHitting", pr.gap_minutes AS "gapMinutes", pr.safety_status AS safety
     FROM providers pr JOIN users u ON u.id = pr.user_id WHERE pr.id = ANY($1::text[])"""

BLOCKED_SQL = """SELECT u AS "userId" FROM UNNEST($2::text[]) AS u
     WHERE EXISTS (SELECT 1 FROM user_blocks WHERE (blocker_user_id = $1 AND blocked_user_id = u) OR (blocker_user_id = u AND blocked_user_id = $1))
       OR EXISTS (SELECT 1 FROM provider_blocks pb JOIN providers pr ON pr.id = pb.provider_id
         WHERE (pr.user_id = $1 AND pb.user_id = u) OR (pr.user_id = u AND pb.user_id = $1))"""

RULES_SQL = """SELECT provider_id AS "providerId", id, weekday, to_char(start_time, 'HH24:MI') AS "startTime", to_char(end_time, 'HH24:MI') AS "endTime",
       court_id AS "courtId", court_explicit AS "courtExplicit", starts_on::text AS "startsOn"
     FROM provider_hours WHERE provider_id = ANY($1::text[]) ORDER BY provider_id, weekday, start_time, id"""

SKIPS_SQL = """SELECT provider_id AS "providerId", weekday, to_char(rule_start_time, 'HH24:MI') AS "startTime", on_date::text AS "onDate"
     FROM provider_availability_skips WHERE provider_id = ANY($1::text[]) AND on_date >= $2 AND on_date <= $3"""

ONCE_SQL = """SELECT provider_id AS "providerId", id, on_date::text AS "onDate", to_char(start_time, 'HH24:MI') AS "startTime",
       to_char(end_time, 'HH24:MI') AS "endTime", court_id AS "courtId", court_explicit AS "courtExplicit"
     FROM provider_availability_once WHERE provider_id = ANY($1::text[]) AND on_date >= $2 AND on_date <= $3 ORDER BY provider_id, on_date, start_time, id"""

WEEKLY_OFF_SQL = """SELECT provider_id AS "providerId", id, starts_at AS "startsAt", ends_at AS "endsAt"
     FROM provider_time_off WHERE provider_id = ANY($1::text[]) AND weekly"""

OFF_SQL = """SELECT provider_id AS "providerId", id, starts_at AS "startsAt", ends_at AS "endsAt", weekly, repeat_until::text AS until, note
     FROM provider_time_off WHERE provider_id = ANY($1::text[]) AND starts_at < $3 AND (ends_at > $2 OR weekly)"""

COURTS_SQL = """SELECT provider_id AS "providerId", id, name FROM courts
     WHERE provider_id = ANY($1::text[]) AND active ORDER BY provider_id, sort_order, name, id"""

BUSY_SQL = (
    """SELECT s.provider_id AS "providerId", s.starts_at AS "startsAt", s.ends_at AS "endsAt" FROM sessions s JOIN offerings so ON so.id = s.offering_id
     WHERE s.provider_id = ANY($1::text[]) AND s.status = 'scheduled' AND s.starts_at < $3 AND s.ends_at > $2
       AND NOT ($4::boolean AND so.booked_from_availability AND NOT EXISTS (SELECT 1 FROM bookings sb WHERE sb.session_id = s.id AND sb.status NOT IN ('cancelled','late_cancelled','expired','declined','withdrawn','superseded')))
       AND """
    + ghost_exclude_sql("s")
    + """
     UNION ALL
     SELECT pr.id AS "providerId", d.starts_at, d.ends_at FROM event_days d JOIN events e ON e.id = d.event_id
       JOIN event_hosts h ON h.event_id = e.id AND h.status = 'accepted' JOIN providers pr ON pr.user_id = h.user_id
     WHERE d.status = 'scheduled' AND e.status IN ('draft','published') AND d.starts_at < $3 AND d.ends_at > $2 AND pr.id = ANY($1::text[])"""
)

PERSONAL_SQL = """SELECT cp0.id AS "providerId", s.starts_at AS "startsAt", s.ends_at AS "endsAt"
     FROM bookings b JOIN sessions s ON s.id = b.session_id JOIN players p ON p.id = b.player_id
       JOIN providers cp ON cp.id = b.provider_id JOIN providers cp0 ON cp0.user_id = p.user_id
     WHERE cp0.id = ANY($1::text[]) AND cp.user_id <> p.user_id AND b.status = 'confirmed' AND s.status = 'scheduled'
       AND s.starts_at < $3 AND s.ends_at > $2"""

PERSONAL_EVENT_SQL = (
    """SELECT cp0.id AS "providerId", d.starts_at AS "startsAt", d.ends_at AS "endsAt"
     FROM event_registrations r JOIN event_options o ON o.id = r.option_id JOIN event_days d ON d.id = ANY("""
    + reg_days_sql("r", "o")
    + """) JOIN events e ON e.id = r.event_id JOIN players p ON p.id = r.player_id JOIN providers cp0 ON cp0.user_id = p.user_id
     WHERE cp0.id = ANY($1::text[]) AND r.status = 'confirmed' AND d.status = 'scheduled' AND e.status IN ('published', 'completed')
       AND d.starts_at < $3 AND d.ends_at > $2"""
)
