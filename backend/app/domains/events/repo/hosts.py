HOST_BY_USER = "SELECT id, lower(email) AS email, CASE WHEN phone_verified_at IS NOT NULL THEN phone END AS phone FROM users WHERE id = $1"

HOST_BY_PHONE = "SELECT id, lower(email) AS email, CASE WHEN phone_verified_at IS NOT NULL THEN phone END AS phone FROM users WHERE ($1::text IS NOT NULL AND phone = $1 AND phone_verified_at IS NOT NULL) LIMIT 1"

HOST_EXISTING = (
    'SELECT COALESCE(($3::text IS NOT NULL AND lower(invite_email) = $3) OR ($4::text IS NOT NULL AND invite_phone = $4), false) AS "sameContact"\n'
    "     FROM event_hosts WHERE event_id = $1 AND status IN ('invited','accepted','pending_host_approval')\n"
    "       AND (($2::text IS NOT NULL AND user_id = $2) OR ($3::text IS NOT NULL AND lower(invite_email) = $3) OR ($4::text IS NOT NULL AND invite_phone = $4))\n"
    "     ORDER BY 1 DESC, id DESC LIMIT 1"
)

HOST_INSERT = "INSERT INTO event_hosts (id, event_id, user_id, invite_email, invite_phone, role, status, invited_by_user_id) VALUES ($1, $2, $3, $4, $5, 'cohost', 'invited', $6)"

PROVIDER_BY_USER = "SELECT 1 FROM providers WHERE user_id = $1"

RESPOND_UPDATE = "UPDATE event_hosts SET status = $3, ended_as = CASE WHEN $3 = 'declined' THEN 'declined' ELSE NULL END, responded_at = now() WHERE event_id = $1 AND user_id = $2 AND status = 'invited' RETURNING id, invited_at AS \"invitedAt\""

USER_CREATED = 'SELECT created_at AS "createdAt" FROM users WHERE id = $1'

HOST_FRESH_UPDATE = "UPDATE event_hosts SET status = 'pending_host_approval' WHERE id = $1"

USER_NAME = "SELECT display_name AS name FROM users WHERE id = $1"

ALLOW_UPDATE = "UPDATE event_hosts SET status = 'accepted', responded_at = now() WHERE id = $1 AND event_id = $2 AND role = 'cohost' AND status = 'pending_host_approval' RETURNING user_id AS \"userId\""

DENY_UPDATE = "UPDATE event_hosts SET status = 'declined', ended_as = 'denied', responded_at = now() WHERE id = $1 AND event_id = $2 AND role = 'cohost' AND status = 'pending_host_approval' RETURNING user_id AS \"userId\""

REMOVE_UPDATE = (
    "UPDATE event_hosts SET status = 'removed', ended_as = CASE status WHEN 'invited' THEN 'withdrawn' ELSE 'taken_off' END, responded_at = now() WHERE id = $1 AND event_id = $2 AND role = 'cohost' AND status IN ('invited','accepted','pending_host_approval')\n"
    '     RETURNING user_id AS "userId"'
)

LEAVE_UPDATE = "UPDATE event_hosts SET status = 'removed', ended_as = 'left', responded_at = now() WHERE event_id = $1 AND user_id = $2 AND role = 'cohost' AND status = 'accepted' RETURNING id"

ATTACH_UPDATE = (
    "UPDATE event_hosts h SET user_id = $1, invite_email = NULL, invite_phone = NULL\n"
    "     WHERE h.id IN (SELECT DISTINCT ON (p.event_id) p.id FROM event_hosts p\n"
    "       WHERE p.user_id IS NULL AND p.status = 'invited'\n"
    "         AND (($2::text IS NOT NULL AND lower(p.invite_email) = $2) OR ($3::text IS NOT NULL AND p.invite_phone = $3))\n"
    "         AND NOT EXISTS (SELECT 1 FROM event_hosts o WHERE o.event_id = p.event_id AND o.user_id = $1 AND o.status IN ('invited','accepted','pending_host_approval'))\n"
    "         AND NOT EXISTS (SELECT 1 FROM user_blocks ub WHERE (ub.blocker_user_id = $1 AND ub.blocked_user_id = p.invited_by_user_id) OR (ub.blocker_user_id = p.invited_by_user_id AND ub.blocked_user_id = $1))\n"
    "         AND NOT EXISTS (SELECT 1 FROM provider_blocks pb JOIN providers bp ON bp.id = pb.provider_id\n"
    "           WHERE (bp.user_id = $1 AND pb.user_id = p.invited_by_user_id) OR (bp.user_id = p.invited_by_user_id AND pb.user_id = $1))\n"
    "       ORDER BY p.event_id, p.invited_at, p.id)\n"
    '     RETURNING h.id AS "hostId", h.event_id AS "eventId", h.invited_by_user_id AS "byUserId"'
)

ATTACH_EVENT = 'SELECT e.id, e.title, u.display_name AS "creatorName" FROM events e JOIN providers pr ON pr.id = e.creator_provider_id JOIN users u ON u.id = pr.user_id WHERE e.id = $1'

INVITER_NAME = "SELECT u.display_name AS \"invitedBy\" FROM event_hosts h LEFT JOIN users u ON u.id = h.invited_by_user_id WHERE h.event_id = $1 AND h.user_id = $2 AND h.status IN ('invited','pending_host_approval')"
