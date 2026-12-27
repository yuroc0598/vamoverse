LINES_OF = "SELECT line, visible FROM profile_line_visibility WHERE owner_user_id = $1"

LINES_OF_MANY = "SELECT owner_user_id AS owner, line, visible FROM profile_line_visibility WHERE owner_user_id = ANY($1)"

PROVIDERS_OF_MANY = "SELECT user_id AS owner FROM providers WHERE user_id = ANY($1)"

JUNIORS_OF_MANY = "SELECT DISTINCT guardian_user_id AS owner FROM players WHERE guardian_user_id = ANY($1) AND removed_at IS NULL"

COACH_FAMILIES_MANY = """SELECT DISTINCT o.owner FROM (
  SELECT p.user_id AS a, p.guardian_user_id AS b FROM providers pr
  JOIN bookings b ON b.provider_id = pr.id JOIN players p ON p.id = b.player_id
  WHERE pr.user_id = $1 AND (p.user_id = ANY($2) OR p.guardian_user_id = ANY($2)) AND b.status NOT IN ('cancelled', 'declined', 'expired')
  UNION ALL
  SELECT p.user_id AS a, p.guardian_user_id AS b FROM providers pr
  JOIN event_registrations r ON r.provider_id = pr.id JOIN players p ON p.id = r.player_id
  WHERE pr.user_id = $1 AND (p.user_id = ANY($2) OR p.guardian_user_id = ANY($2)) AND r.status NOT IN ('cancelled', 'declined', 'expired', 'withdrawn')
) x CROSS JOIN LATERAL (VALUES (x.a), (x.b)) AS o(owner) WHERE o.owner IS NOT NULL AND o.owner = ANY($2)"""

PROVIDER_OF_OWNER = "SELECT id FROM providers WHERE user_id = $1"

HAS_JUNIOR = "SELECT 1 FROM players WHERE guardian_user_id = $1 AND removed_at IS NULL LIMIT 1"

COACHES_FAMILY = """SELECT 1 FROM providers pr WHERE pr.user_id = $1 AND (
  EXISTS (SELECT 1 FROM bookings b JOIN players p ON p.id = b.player_id
    WHERE b.provider_id = pr.id AND (p.user_id = $2 OR p.guardian_user_id = $2)
    AND b.status NOT IN ('cancelled', 'declined', 'expired'))
  OR EXISTS (SELECT 1 FROM event_registrations r JOIN players p ON p.id = r.player_id
    WHERE r.provider_id = pr.id AND (p.user_id = $2 OR p.guardian_user_id = $2)
    AND r.status NOT IN ('cancelled', 'declined', 'expired', 'withdrawn'))
) LIMIT 1"""

SET_LINE = """INSERT INTO profile_line_visibility (owner_user_id, line, visible, updated_at)
  VALUES ($1, $2, $3, now()) ON CONFLICT (owner_user_id, line) DO UPDATE SET visible = $3, updated_at = now()"""

PROVIDER_USER_OF = "SELECT user_id FROM providers WHERE id = $1"

MIRROR_COLUMN_SQL = {
    "show_credentials": "UPDATE providers SET show_credentials = $2 WHERE id = $1",
    "show_upcoming": "UPDATE providers SET show_upcoming = $2 WHERE id = $1",
}

HAS_COACH_AS_PLAYER = """SELECT 1 FROM players p
  WHERE (p.user_id = $1 OR p.guardian_user_id = $1) AND p.removed_at IS NULL
  AND (EXISTS (SELECT 1 FROM bookings b WHERE b.player_id = p.id AND b.status NOT IN ('cancelled', 'declined', 'expired', 'withdrawn'))
    OR EXISTS (SELECT 1 FROM event_registrations r WHERE r.player_id = p.id AND r.status NOT IN ('cancelled', 'declined', 'expired', 'withdrawn')))
  LIMIT 1"""
