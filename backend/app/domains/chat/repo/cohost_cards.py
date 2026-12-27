HOST_EVENT_TITLE = "SELECT e.title FROM event_hosts h JOIN events e ON e.id = h.event_id WHERE h.id = $1"

PROVIDER_OF_USER = "SELECT id FROM providers WHERE user_id = $1"

COHOST_POSTED = "SELECT 1 FROM messages WHERE update_kind = 'cohost_invite' AND subject_type = 'invite' AND subject_id = $1 LIMIT 1"
