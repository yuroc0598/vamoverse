LIST = """SELECT id, kind, title, body, link, read_at AS "readAt", created_at AS "createdAt" FROM notifications
         WHERE user_id = $1 ORDER BY created_at DESC LIMIT $2"""

UNREAD = "SELECT count(*)::int AS n FROM notifications WHERE user_id = $1 AND read_at IS NULL"

MARK_READ = "UPDATE notifications SET read_at = now() WHERE user_id = $1 AND read_at IS NULL"
