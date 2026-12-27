CREATE TABLE follows (
  follower_user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  followed_user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  source           text NOT NULL CHECK (source IN ('tap', 'request', 'booking', 'qr')),
  created_at       timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (follower_user_id, followed_user_id),
  CHECK (follower_user_id <> followed_user_id)
);
CREATE INDEX follows_followed_idx ON follows (followed_user_id);
ALTER TABLE follows ENABLE ROW LEVEL SECURITY;

CREATE TABLE pair_message_counts (
  user_a     text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  user_b     text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  a_count    int NOT NULL DEFAULT 0 CHECK (a_count >= 0),
  b_count    int NOT NULL DEFAULT 0 CHECK (b_count >= 0),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_a, user_b),
  CHECK (user_a < user_b)
);
ALTER TABLE pair_message_counts ENABLE ROW LEVEL SECURITY;

ALTER TABLE users ADD COLUMN share_code text NOT NULL DEFAULT ('s1_' || md5(gen_random_uuid()::text));
ALTER TABLE users ADD COLUMN followers_seen_at timestamptz;
CREATE UNIQUE INDEX users_share_code_idx ON users (share_code);

ALTER TABLE connections DROP CONSTRAINT connections_source_check;
ALTER TABLE connections ADD CONSTRAINT connections_source_check
  CHECK (source IN ('booking', 'invite', 'request', 'phone_invite', 'follow'));

UPDATE users SET followers_seen_at = now() WHERE followers_seen_at IS NULL;

DELETE FROM connections c
WHERE EXISTS (
  SELECT 1 FROM user_blocks b
  WHERE (b.blocker_user_id = c.user_a AND b.blocked_user_id = c.user_b)
  OR (b.blocker_user_id = c.user_b AND b.blocked_user_id = c.user_a)
) OR EXISTS (
  SELECT 1 FROM provider_blocks pb JOIN providers p ON p.id = pb.provider_id
  WHERE (p.user_id = c.user_a AND pb.user_id = c.user_b)
  OR (p.user_id = c.user_b AND pb.user_id = c.user_a)
);

INSERT INTO follows (follower_user_id, followed_user_id, source, created_at)
SELECT c.user_a, c.user_b, CASE WHEN c.source = 'request' THEN 'request' ELSE 'booking' END, c.created_at
FROM connections c
JOIN users ua ON ua.id = c.user_a AND ua.deleted_at IS NULL
JOIN users ub ON ub.id = c.user_b AND ub.deleted_at IS NULL
ON CONFLICT DO NOTHING;
INSERT INTO follows (follower_user_id, followed_user_id, source, created_at)
SELECT c.user_b, c.user_a, CASE WHEN c.source = 'request' THEN 'request' ELSE 'booking' END, c.created_at
FROM connections c
JOIN users ua ON ua.id = c.user_a AND ua.deleted_at IS NULL
JOIN users ub ON ub.id = c.user_b AND ub.deleted_at IS NULL
ON CONFLICT DO NOTHING;

CREATE TEMPORARY TABLE req_eligible AS
SELECT r.id, r.from_user_id AS from_id, r.to_user_id AS to_id, r.note, r.created_at,
  LEAST(r.from_user_id, r.to_user_id) AS a,
  GREATEST(r.from_user_id, r.to_user_id) AS b,
  (SELECT COUNT(*) FROM providers p WHERE p.user_id IN (r.from_user_id, r.to_user_id)) AS provider_count,
  (SELECT p.id FROM providers p WHERE p.user_id IN (r.from_user_id, r.to_user_id) LIMIT 1) AS one_provider_id,
  (SELECT p.user_id FROM providers p WHERE p.user_id IN (r.from_user_id, r.to_user_id) LIMIT 1) AS one_provider_user,
  CASE WHEN (SELECT p.user_id FROM providers p WHERE p.user_id IN (r.from_user_id, r.to_user_id) LIMIT 1) = r.from_user_id
    THEN r.to_user_id ELSE r.from_user_id END AS direct_other,
  (SELECT COUNT(*) FROM providers p WHERE p.user_id IN (r.from_user_id, r.to_user_id)) <> 1
  OR NOT (
    EXISTS (
      SELECT 1 FROM clients cl JOIN players p ON p.id = cl.player_id
      WHERE cl.provider_id = (SELECT p.id FROM providers p WHERE p.user_id IN (r.from_user_id, r.to_user_id) LIMIT 1)
      AND (p.user_id = CASE WHEN (SELECT p.user_id FROM providers p WHERE p.user_id IN (r.from_user_id, r.to_user_id) LIMIT 1) = r.from_user_id THEN r.to_user_id ELSE r.from_user_id END
        OR p.guardian_user_id = CASE WHEN (SELECT p.user_id FROM providers p WHERE p.user_id IN (r.from_user_id, r.to_user_id) LIMIT 1) = r.from_user_id THEN r.to_user_id ELSE r.from_user_id END)
    )
    AND NOT EXISTS (
      SELECT 1 FROM clients cl JOIN players p ON p.id = cl.player_id
      WHERE cl.provider_id = (SELECT p.id FROM providers p WHERE p.user_id IN (r.from_user_id, r.to_user_id) LIMIT 1) AND cl.status = 'active'
      AND (p.user_id = CASE WHEN (SELECT p.user_id FROM providers p WHERE p.user_id IN (r.from_user_id, r.to_user_id) LIMIT 1) = r.from_user_id THEN r.to_user_id ELSE r.from_user_id END
        OR p.guardian_user_id = CASE WHEN (SELECT p.user_id FROM providers p WHERE p.user_id IN (r.from_user_id, r.to_user_id) LIMIT 1) = r.from_user_id THEN r.to_user_id ELSE r.from_user_id END)
    )
    AND NOT EXISTS (
      SELECT 1 FROM bookings b JOIN sessions s ON s.id = b.session_id
      WHERE b.provider_id = (SELECT p.id FROM providers p WHERE p.user_id IN (r.from_user_id, r.to_user_id) LIMIT 1)
      AND b.booked_by_user_id = CASE WHEN (SELECT p.user_id FROM providers p WHERE p.user_id IN (r.from_user_id, r.to_user_id) LIMIT 1) = r.from_user_id THEN r.to_user_id ELSE r.from_user_id END
      AND b.status IN ('confirmed', 'invited', 'requested', 'held', 'offered') AND s.status = 'scheduled' AND s.starts_at > now()
    )
    AND NOT EXISTS (
      SELECT 1 FROM event_registrations er JOIN events e ON e.id = er.event_id
      WHERE e.creator_provider_id = (SELECT p.id FROM providers p WHERE p.user_id IN (r.from_user_id, r.to_user_id) LIMIT 1)
      AND er.booked_by_user_id = CASE WHEN (SELECT p.user_id FROM providers p WHERE p.user_id IN (r.from_user_id, r.to_user_id) LIMIT 1) = r.from_user_id THEN r.to_user_id ELSE r.from_user_id END
      AND er.status IN ('held', 'confirmed', 'waitlisted', 'offered') AND e.status = 'published'
      AND (SELECT max(d.ends_at) FROM event_days d WHERE d.event_id = e.id) > now()
    )
  ) AS chat_allowed
FROM connection_requests r
WHERE r.status = 'pending'
AND r.created_at > now() - interval '30 days'
AND NOT EXISTS (
  SELECT 1 FROM connection_request_hides h WHERE h.request_id = r.id AND h.user_id IN (r.from_user_id, r.to_user_id)
)
AND NOT EXISTS (
  SELECT 1 FROM user_blocks b
  WHERE (b.blocker_user_id = r.from_user_id AND b.blocked_user_id = r.to_user_id)
  OR (b.blocker_user_id = r.to_user_id AND b.blocked_user_id = r.from_user_id)
)
AND NOT EXISTS (
  SELECT 1 FROM provider_blocks pb JOIN providers p ON p.id = pb.provider_id
  WHERE (p.user_id = r.from_user_id AND pb.user_id = r.to_user_id)
  OR (p.user_id = r.to_user_id AND pb.user_id = r.from_user_id)
)
AND EXISTS (
  SELECT 1 FROM users u WHERE u.id = r.from_user_id AND u.onboarded_at IS NOT NULL AND u.adult_confirmed_at IS NOT NULL AND u.deleted_at IS NULL
)
AND EXISTS (
  SELECT 1 FROM users u WHERE u.id = r.to_user_id AND u.onboarded_at IS NOT NULL AND u.adult_confirmed_at IS NOT NULL AND u.deleted_at IS NULL
)
AND NOT EXISTS (
  SELECT 1 FROM connections c WHERE c.user_a = LEAST(r.from_user_id, r.to_user_id) AND c.user_b = GREATEST(r.from_user_id, r.to_user_id)
);

INSERT INTO follows (follower_user_id, followed_user_id, source, created_at)
SELECT from_id, to_id, 'request', created_at FROM req_eligible
ON CONFLICT DO NOTHING;

INSERT INTO conversations (id, kind, pair_user_a, pair_user_b, title)
SELECT 'cnv_' || md5('req-pair:' || t.id), 'pair', t.a, t.b, ''
FROM req_eligible t
WHERE t.note IS NOT NULL AND t.provider_count <> 1
ON CONFLICT DO NOTHING;

INSERT INTO conversations (id, provider_id, kind, direct_user_id, title)
SELECT 'cnv_' || md5('req-direct:' || t.id), t.one_provider_id, 'direct',
  t.direct_other,
  (SELECT u.display_name FROM users u WHERE u.id = t.direct_other)
FROM req_eligible t
WHERE t.note IS NOT NULL AND t.provider_count = 1
AND t.chat_allowed
ON CONFLICT DO NOTHING;

INSERT INTO conversation_members (conversation_id, user_id)
SELECT c.id, t.from_id FROM req_eligible t
JOIN conversations c ON c.kind = 'pair' AND c.pair_user_a = t.a AND c.pair_user_b = t.b
WHERE t.note IS NOT NULL AND t.provider_count <> 1
AND NOT EXISTS (
  SELECT 1 FROM conversation_members m
  WHERE m.conversation_id = c.id AND m.user_id IN (t.from_id, t.to_id) AND m.left_at IS NOT NULL
)
UNION
SELECT c.id, t.to_id FROM req_eligible t
JOIN conversations c ON c.kind = 'pair' AND c.pair_user_a = t.a AND c.pair_user_b = t.b
WHERE t.note IS NOT NULL AND t.provider_count <> 1
AND NOT EXISTS (
  SELECT 1 FROM conversation_members m
  WHERE m.conversation_id = c.id AND m.user_id IN (t.from_id, t.to_id) AND m.left_at IS NOT NULL
)
UNION
SELECT c.id, t.from_id FROM req_eligible t
JOIN conversations c ON c.kind = 'direct' AND c.provider_id = t.one_provider_id
  AND c.direct_user_id = t.direct_other
WHERE t.note IS NOT NULL AND t.provider_count = 1
AND NOT EXISTS (
  SELECT 1 FROM conversation_members m
  WHERE m.conversation_id = c.id AND m.user_id IN (t.from_id, t.to_id) AND m.left_at IS NOT NULL
)
AND t.chat_allowed
UNION
SELECT c.id, t.to_id FROM req_eligible t
JOIN conversations c ON c.kind = 'direct' AND c.provider_id = t.one_provider_id
  AND c.direct_user_id = t.direct_other
WHERE t.note IS NOT NULL AND t.provider_count = 1
AND NOT EXISTS (
  SELECT 1 FROM conversation_members m
  WHERE m.conversation_id = c.id AND m.user_id IN (t.from_id, t.to_id) AND m.left_at IS NOT NULL
)
AND t.chat_allowed
ON CONFLICT (conversation_id, user_id) DO NOTHING;

INSERT INTO messages (id, conversation_id, sender_user_id, body, kind, created_at)
SELECT 'msg_' || md5('req-note:' || t.id), c.id, t.from_id, t.note, 'text', t.created_at
FROM req_eligible t
JOIN conversations c ON c.kind = 'pair' AND c.pair_user_a = t.a AND c.pair_user_b = t.b
WHERE t.note IS NOT NULL AND t.provider_count <> 1
AND NOT EXISTS (
  SELECT 1 FROM conversation_members m
  WHERE m.conversation_id = c.id AND m.user_id IN (t.from_id, t.to_id) AND m.left_at IS NOT NULL
)
ON CONFLICT DO NOTHING;

INSERT INTO messages (id, conversation_id, sender_user_id, body, kind, created_at)
SELECT 'msg_' || md5('req-note:' || t.id), c.id, t.from_id, t.note, 'text', t.created_at
FROM req_eligible t
JOIN conversations c ON c.kind = 'direct' AND c.provider_id = t.one_provider_id
  AND c.direct_user_id = t.direct_other
WHERE t.note IS NOT NULL AND t.provider_count = 1
AND NOT EXISTS (
  SELECT 1 FROM conversation_members m
  WHERE m.conversation_id = c.id AND m.user_id IN (t.from_id, t.to_id) AND m.left_at IS NOT NULL
)
AND t.chat_allowed
ON CONFLICT DO NOTHING;

UPDATE conversations SET last_message_at = t.created_at
FROM req_eligible t
WHERE t.note IS NOT NULL AND t.provider_count <> 1
AND conversations.kind = 'pair' AND conversations.pair_user_a = t.a AND conversations.pair_user_b = t.b
AND EXISTS (SELECT 1 FROM messages m WHERE m.id = 'msg_' || md5('req-note:' || t.id))
AND (conversations.last_message_at IS NULL OR conversations.last_message_at < t.created_at);

UPDATE conversations SET last_message_at = t.created_at
FROM req_eligible t
WHERE t.note IS NOT NULL AND t.provider_count = 1
AND conversations.kind = 'direct' AND conversations.provider_id = t.one_provider_id
AND conversations.direct_user_id = t.direct_other
AND EXISTS (SELECT 1 FROM messages m WHERE m.id = 'msg_' || md5('req-note:' || t.id))
AND (conversations.last_message_at IS NULL OR conversations.last_message_at < t.created_at);

INSERT INTO pair_message_counts (user_a, user_b, a_count, b_count)
SELECT t.a, t.b,
  CASE WHEN t.from_id < t.to_id THEN 1 ELSE 0 END,
  CASE WHEN t.from_id < t.to_id THEN 0 ELSE 1 END
FROM req_eligible t
JOIN messages m ON m.id = 'msg_' || md5('req-note:' || t.id)
WHERE t.note IS NOT NULL
ON CONFLICT DO NOTHING;

DROP TABLE req_eligible;
