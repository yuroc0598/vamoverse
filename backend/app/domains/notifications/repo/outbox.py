ENQUEUE = """INSERT INTO notifications (id, user_id, kind, title, body, link, dedupe_key, email_status, sms_status, push_status)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) ON CONFLICT (dedupe_key) DO NOTHING"""
