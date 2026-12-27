from app.domains.students.repo.students import booked

LEVEL_COLUMNS = 'utr_singles::float AS "utrSingles", utr_doubles::float AS "utrDoubles", ntrp::float AS ntrp, wtn::float AS wtn, tier'

OWN_LEVEL = f"SELECT display_name AS name, {LEVEL_COLUMNS} FROM players WHERE id = $1"


PROVIDER_ROW = f"""SELECT pr.slug, pr.offers_coaching AS coaching, pr.offers_hitting AS hitting, pr.gap_minutes AS "gapMinutes",
         pr.cancel_window_hours AS "cancelWindowHours", pr.late_cancel_fee_pct AS "lateCancelFeePct",
         (SELECT count(*)::int FROM clients c WHERE c.provider_id = pr.id AND {booked("c.provider_id", "c.player_id")}) AS students
       FROM providers pr WHERE pr.id = $1"""


KIDS = f"SELECT id, display_name AS name, avatar_url AS \"photoUrl\", {LEVEL_COLUMNS} FROM players WHERE guardian_user_id = $1 AND removed_at IS NULL ORDER BY COALESCE(date_part('year', birth_date)::int, birth_year), display_name, id"

COURT_NAMES = "SELECT name FROM courts WHERE provider_id = $1 ORDER BY sort_order, name, id"
