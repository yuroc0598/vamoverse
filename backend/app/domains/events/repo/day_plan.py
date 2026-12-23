DAY_SELECT_SQL = 'SELECT id, starts_at AS "startsAt", status FROM event_days WHERE id = $1 AND event_id = $2'


DAY_UPDATE_SQL = "UPDATE event_days SET plan = $2, plan_skills = $3, plan_note = $4 WHERE id = $1"
