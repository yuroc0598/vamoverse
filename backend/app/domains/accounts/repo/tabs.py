PROVIDER_FLAGS = "SELECT offers_coaching AS coaching, offers_hitting AS hitting FROM providers WHERE id = $1"

NEW_FOLLOWERS = """SELECT COUNT(*) AS n FROM follows f JOIN users u ON u.id = f.follower_user_id
  WHERE f.followed_user_id = $1 AND f.created_at > COALESCE((SELECT followers_seen_at FROM users WHERE id = $1), '-infinity'::timestamptz)"""
