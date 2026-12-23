COACH_NAV = """SELECT pr.timezone, pr.offers_coaching AS coaching, pr.offers_hitting AS hitting, (pr.charges_enabled AND pr.stripe_account_id IS NOT NULL) AS charges,
       EXISTS (SELECT 1 FROM event_hosts h WHERE h.user_id = $2 AND h.status = 'accepted') AS hosts,
       (SELECT count(*) FROM notifications n WHERE n.user_id = $2 AND n.read_at IS NULL)::int AS unread
     FROM providers pr WHERE pr.id = $1"""
