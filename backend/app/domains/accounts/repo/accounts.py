from app.domains.bookings.repo.owed import OWED_AMOUNT_SQL, PLAYER_OWES_SQL
from app.domains.bookings.repo.status import UNSETTLED_SQL
from app.domains.payments.repo.direct import CLEAR_CLAIM, unclaimed_sql

NO_NAME = "Player"

BOOKING_DUE = f"CASE WHEN b.payment_status IN ('due','failed') THEN {unclaimed_sql('b', OWED_AMOUNT_SQL, PLAYER_OWES_SQL)} ELSE 0 END"

BOOKING_OWED_ALIVE = f"""(b.payment_status = 'charging' OR b.sent_at IS NOT NULL
      OR (b.status NOT IN ('expired','declined','withdrawn','superseded')
        AND (b.status NOT IN ('cancelled','invited') OR b.payment_status = 'failed' OR ({BOOKING_DUE}) > 0)))"""

REG_DUE = f"CASE WHEN r.payment_status IN ('due','failed') THEN {unclaimed_sql('r', 'COALESCE(r.balance_due_cents, r.price_cents)')} ELSE 0 END"

REG_OWED_ALIVE = f"""(r.payment_status IN ('charging','disputed') OR r.sent_at IS NOT NULL
      OR (r.status NOT IN ('expired','declined','withdrawn','superseded')
        AND (r.status NOT IN ('cancelled','invited') OR r.payment_status = 'failed' OR ({REG_DUE}) > 0)))"""

ACTOR_SQL = """
  SELECT u.id AS "userId", u.email, u.phone,
         CASE WHEN u.onboarded_at IS NULL AND u.display_name = 'Player' THEN '' ELSE u.display_name END AS "displayName", u.username, u.is_admin AS "isAdmin",
         u.adult_confirmed_at IS NOT NULL AS "adultConfirmed", u.onboarded_at IS NOT NULL AS "onboarded",
         u.setup_open AS "setupOpen", u.setup_data AS "setupData",
         p.id AS "playerId", pr.id AS "providerId",
         (u.phone IS NOT NULL AND u.phone_verified_at IS NOT NULL) AS "phoneVerified",
         CASE WHEN u.password_set_at IS NULL THEN 'setPassword' WHEN u.onboarded_at IS NULL THEN 'setup' ELSE 'done' END AS next,
         u.password_set_at IS NOT NULL AS "hasPassword",
         (u.plays_tennis IS DISTINCT FROM false AND p.utr_singles IS NULL AND p.utr_doubles IS NULL AND p.ntrp IS NULL AND p.wtn IS NULL
           AND p.tier IS NULL) AS "needsRatingOrTier",
         NOT EXISTS (SELECT 1 FROM bookings b WHERE b.player_id = p.id) AS "canSkipLevel"
  FROM users u
  JOIN players p ON p.user_id = u.id
  LEFT JOIN providers pr ON pr.user_id = u.id
  WHERE u.id = $1"""

INSERT_USER = "INSERT INTO users (id, email, phone, display_name) VALUES ($1, $2, $3, $4) ON CONFLICT (id) DO NOTHING"

INSERT_PLAYER = "INSERT INTO players (id, user_id, display_name) VALUES ($1, $2, $3) ON CONFLICT (user_id) DO NOTHING"

VERIFIED_OWNER = "SELECT id FROM users WHERE phone = $1 AND phone_verified_at IS NOT NULL AND id <> $2"

RELEASE_UNVERIFIED = """UPDATE users SET phone = NULL, email = COALESCE(email, 'released+' || id || '@invalid'), updated_at = now()
     WHERE phone = $1 AND id <> $2 AND phone_verified_at IS NULL"""

STAMP_PHONE = "UPDATE users SET phone = $2, phone_verified_at = now() WHERE id = $1 RETURNING id"

SET_EMAIL = "UPDATE users SET email = $2, notify_email = CASE WHEN $2::text IS NULL THEN false ELSE notify_email END, updated_at = now() WHERE id = $1"

SHOW_NAME_GUARD = "SELECT (adult_confirmed_at IS NOT NULL AND onboarded_at IS NOT NULL AND deleted_at IS NULL) AS adult FROM users WHERE id = $1 FOR UPDATE"

SET_SHOW_NAME = "UPDATE users SET show_name_in_new_groups = $2, updated_at = now() WHERE id = $1 AND show_name_in_new_groups IS DISTINCT FROM $2"

MIRROR_BIO = "UPDATE providers SET bio = $2 WHERE user_id = $1"

GET_ACCOUNT = """SELECT CASE WHEN users.onboarded_at IS NULL AND users.display_name = 'Player' THEN '' ELSE users.display_name END AS "displayName", users.email, users.phone, (users.phone IS NOT NULL AND users.phone_verified_at IS NOT NULL) AS "phoneVerified",
       users.phone_verified_at AS "phoneVerifiedAt", users.notify_email AS "notifyEmail", users.notify_sms AS "notifySms",
       users.notify_push AS "notifyPush", users.timezone, users.username, users.find_visibility AS "findVisibility", users.show_name_in_new_groups AS "showNameInNewGroups", users.city, COALESCE(NULLIF(pr.bio, ''), users.about_me) AS "aboutMe", users.avatar_url AS "photoUrl",
       (SELECT p.id FROM players p WHERE p.user_id = users.id AND p.removed_at IS NULL) AS "playerId"
     FROM users LEFT JOIN providers pr ON pr.user_id = users.id WHERE users.id = $1"""


DELETION_BLOCKER = f"""SELECT 'booking' AS reason FROM bookings b LEFT JOIN players p ON p.id = b.player_id JOIN sessions s ON s.id = b.session_id
       WHERE (p.user_id = $1 OR p.guardian_user_id = $1 OR b.booked_by_user_id = $1) AND {UNSETTLED_SQL} AND s.ends_at > $2
     UNION ALL
     SELECT 'teaching' FROM bookings b JOIN sessions s ON s.id = b.session_id JOIN providers pr ON pr.id = b.provider_id
       WHERE pr.user_id = $1 AND {UNSETTLED_SQL} AND s.ends_at > $2
     UNION ALL
     SELECT 'charging' FROM bookings b JOIN providers pr ON pr.id = b.provider_id
       WHERE b.payment_status = 'charging' AND (b.booked_by_user_id = $1 OR pr.user_id = $1)
     UNION ALL
     SELECT 'owing' FROM bookings b WHERE b.booked_by_user_id = $1 AND b.payment_status IN ('due','failed') AND {BOOKING_OWED_ALIVE}
     UNION ALL
     SELECT 'hosting' FROM events e JOIN providers pr ON pr.id = e.creator_provider_id
       WHERE pr.user_id = $1 AND e.status IN ('draft','published')
         AND EXISTS (SELECT 1 FROM event_registrations r WHERE r.event_id = e.id AND r.status IN ('held','confirmed','waitlisted','offered'))
         AND EXISTS (SELECT 1 FROM event_days d WHERE d.event_id = e.id AND d.status = 'scheduled' AND d.ends_at > $2)"""


def delete_from(table: str) -> str:
    return f"DELETE FROM {table} WHERE user_id = $1"


LOCK_PROVIDER_SESSIONS = "SELECT 1 FROM sessions s JOIN providers pr ON pr.id = s.provider_id WHERE pr.user_id = $1 AND s.status = 'scheduled' FOR UPDATE OF s"

DELETE_OWN_PLAYERS = "DELETE FROM players WHERE guardian_user_id = $1"

DELETE_PHOTOS = "DELETE FROM photos WHERE user_id = $1"

NULL_PLAYER_AVATARS = "UPDATE players SET avatar_url = NULL WHERE user_id = $1"

DELETE_CONVERSATION_MEMBERS = "DELETE FROM conversation_members WHERE user_id = $1"

REMOVE_COHOST = "UPDATE event_hosts SET status = 'removed' WHERE user_id = $1 AND role = 'cohost' AND status IN ('invited','accepted','pending_host_approval')"

PRUNE_EMAIL_PHONE_INVITES = """DELETE FROM event_hosts h USING users u WHERE u.id = $1 AND h.user_id IS NULL AND h.status = 'invited'
                   AND (lower(h.invite_email) = lower(u.email) OR h.invite_phone = u.phone)"""

DELETE_LESSON_NOTES = "DELETE FROM lesson_notes WHERE provider_id IN (SELECT id FROM providers WHERE user_id = $1)"

DELETE_PHONE_CHALLENGES = "DELETE FROM phone_change_challenges WHERE user_id = $1"

DELETE_PASSWORD_PROOFS = "DELETE FROM password_change_proofs WHERE user_id = $1"

DELETE_PHONE_NOTICES = "DELETE FROM phone_change_notices WHERE user_id = $1"

ARCHIVE_OFFERINGS = "UPDATE offerings o SET status = 'archived' FROM providers pr WHERE pr.user_id = $1 AND o.provider_id = pr.id"

CANCEL_FUTURE_SESSIONS = """UPDATE sessions s SET status = 'cancelled', cancel_reason = 'No longer offered' FROM providers pr
                   WHERE pr.user_id = $1 AND s.provider_id = pr.id AND s.status = 'scheduled' AND s.starts_at > $2::timestamptz"""

CANCEL_PAYMENTS = """UPDATE payments p SET status = 'canceled', updated_at = now() FROM providers pr
                   WHERE pr.user_id = $1 AND p.provider_id = pr.id AND p.status IN ('pending','failed')"""


WAIVE_CLAIMS = f"""UPDATE bookings b SET payment_status = 'waived', {CLEAR_CLAIM}, updated_at = now() FROM providers pr
                   WHERE pr.user_id = $1 AND b.provider_id = pr.id AND b.payment_status IN ('due','failed')"""


DELETE_CERTIFICATIONS = "DELETE FROM provider_certifications c USING providers pr WHERE pr.user_id = $1 AND c.provider_id = pr.id"

UNLIST_PROVIDER = """UPDATE providers SET listed = false, charges_enabled = false, payouts_enabled = false, bio = NULL, headline = NULL,
                     slug = 'deleted-' || substr(md5(id), 1, 12) WHERE user_id = $1"""

TOMBSTONE_PLAYERS = """UPDATE players SET display_name = 'Deleted player', birth_date = NULL, gender = NULL, utr_singles = NULL, utr_doubles = NULL,
                     ntrp = NULL, wtn = NULL, utr_profile_id = NULL WHERE user_id = $1"""

TOMBSTONE_USER = """UPDATE users SET display_name = 'Deleted user', about_me = NULL, username = 'deleted_' || substr(md5(id), 1, 12), email = 'deleted+' || id || '@invalid', phone = NULL, phone_verified_at = NULL, avatar_url = NULL, password_hash = NULL,
                     notify_email = false, notify_sms = false, notify_push = false, stripe_customer_id = NULL, deleted_at = COALESCE(deleted_at, now()) WHERE id = $1"""

DELETE_PROVIDER_FEEDS = "DELETE FROM calendar_provider_feeds WHERE user_id = $1"

FIND_BY_CONTACT = """SELECT id FROM users WHERE ($1::text IS NOT NULL AND lower(email) = $1) OR ($2::text IS NOT NULL AND phone = $2) LIMIT 1"""

PLAYERS_OF_USER = "SELECT id FROM players WHERE guardian_user_id = $1 OR user_id = $1"

SAVE_PLAYS_TENNIS = "UPDATE users SET plays_tennis = $2 WHERE id = $1"

IS_JUNIOR = "SELECT 1 FROM users WHERE id = $1 AND adult_confirmed_at IS NULL"

PRIVACY_GET = 'SELECT name_searchable AS "findByName", find_by_username AS "findByUsername", find_by_phone AS "findByPhone", find_by_email AS "findByEmail" FROM users WHERE id = $1'

PRIVACY_KIDS = "SELECT display_name AS name FROM players WHERE guardian_user_id = $1 AND removed_at IS NULL ORDER BY COALESCE(date_part('year', birth_date)::int, birth_year), display_name, id"

EMAIL_OF = "SELECT email FROM users WHERE id = $1"

CLAIM_ONBOARD = "UPDATE users SET onboarded_at = now(), updated_at = now() WHERE id = $1 AND onboarded_at IS NULL RETURNING id"

COMPLETE_ONBOARD = "UPDATE users SET adult_confirmed_at = now(), display_name = $2, goals = $3, city = COALESCE($4, city), updated_at = now() WHERE id = $1"

SAVE_SETUP = """UPDATE users SET adult_confirmed_at = now(), onboarded_at = COALESCE(onboarded_at, now()),
       display_name = COALESCE($2, display_name), goals = COALESCE($3, goals), city = COALESCE($4, city),
       setup_data = setup_data || $5::jsonb, setup_open = true, updated_at = now() WHERE id = $1"""

CLOSE_SETUP = "UPDATE users SET setup_open = false, updated_at = now() WHERE id = $1"

SETUP_OPEN_OF = "SELECT setup_open FROM users WHERE id = $1"

PROVIDER_USER_OF = "SELECT user_id FROM providers WHERE id = $1"

OPEN_SETUP = "UPDATE users SET setup_open = true, updated_at = now() WHERE id = $1"

SAVE_ROLES = "UPDATE users SET setup_data = setup_data || $2::jsonb, updated_at = now() WHERE id = $1"

SETUP_STATE_SQL = """SELECT u.display_name AS "displayName", u.goals, u.setup_data AS "setupData", u.plays_tennis AS "playsTennis",
       u.adult_confirmed_at IS NOT NULL AS "adult",
       (SELECT count(*)::int FROM players p WHERE p.guardian_user_id = u.id AND p.removed_at IS NULL) AS "juniors",
       (SELECT p.id FROM players p WHERE p.user_id = u.id) AS "playerId", pr.id AS "providerId"
     FROM users u LEFT JOIN providers pr ON pr.user_id = u.id WHERE u.id = $1"""

OWN_RATINGS_SQL = """SELECT p.utr_singles AS "utrSingles", p.utr_doubles AS "utrDoubles", p.ntrp, p.wtn,
       p.utr_profile_id AS "utrProfileId", p.tier FROM players p WHERE p.user_id = $1"""

DELETE_BLOCKER_BOOKINGS = f"""SELECT b.id AS "bookingId", s.id AS "sessionId", o.kind, o.title, s.starts_at AS "startsAt", o.timezone,
     COALESCE(p.display_name, b.player_name) AS "playerName", p.guardian_user_id IS NOT NULL AS "junior",
     b.price_cents AS "amountCents", ({BOOKING_DUE})::int AS "dueCents", b.payment_status AS "paymentStatus",
     b.sent_method AS "sentMethod", b.sent_at AS "sentAt", b.sent_cents AS "sentCents", b.status, cu.display_name AS "coachName",
     CASE WHEN pr.user_id = $1 THEN 'teaching' ELSE 'mine' END AS side
   FROM bookings b JOIN sessions s ON s.id = b.session_id JOIN offerings o ON o.id = b.offering_id
     LEFT JOIN players p ON p.id = b.player_id JOIN providers pr ON pr.id = b.provider_id JOIN users cu ON cu.id = pr.user_id
   WHERE (b.booked_by_user_id = $1 OR p.user_id = $1 OR p.guardian_user_id = $1 OR pr.user_id = $1)
     AND (s.status = 'scheduled' AND b.status IN ('held', 'invited', 'requested', 'confirmed', 'waitlisted', 'offered') AND s.ends_at > $2
       OR (b.payment_status IN ('due', 'charging', 'failed') AND {BOOKING_OWED_ALIVE}))
   ORDER BY s.starts_at, b.id"""

DELETE_BLOCKER_REGISTRATIONS = f"""SELECT r.id AS "registrationId", e.id AS "eventId", e.title,
     COALESCE(p.display_name, r.player_name) AS "playerName", p.guardian_user_id IS NOT NULL AS "junior",
     r.price_cents AS "amountCents", ({REG_DUE})::int AS "dueCents", r.payment_status AS "paymentStatus",
     r.sent_method AS "sentMethod", r.sent_at AS "sentAt", r.sent_cents AS "sentCents", r.status, cu.display_name AS "coachName",
     (SELECT MIN(d.starts_at) FROM event_days d WHERE d.event_id = e.id AND d.status = 'scheduled') AS "startsAt",
     e.timezone AS "timezone",
     CASE WHEN pr.user_id = $1 THEN 'hosting' ELSE 'mine' END AS side
   FROM event_registrations r JOIN events e ON e.id = r.event_id JOIN providers pr ON pr.id = e.creator_provider_id
     JOIN users cu ON cu.id = pr.user_id
     LEFT JOIN players p ON p.id = r.player_id
   WHERE (r.booked_by_user_id = $1 OR p.user_id = $1 OR p.guardian_user_id = $1 OR pr.user_id = $1)
     AND (r.status IN ('held', 'confirmed', 'waitlisted', 'offered')
       AND EXISTS (SELECT 1 FROM event_days d WHERE d.event_id = e.id AND d.status = 'scheduled' AND d.ends_at > $2)
       OR (r.payment_status IN ('due', 'failed', 'disputed') AND {REG_OWED_ALIVE}))
   ORDER BY r.created_at, r.id"""

DELETE_BLOCKER_KIDS = "SELECT display_name AS name FROM players WHERE guardian_user_id = $1 AND removed_at IS NULL ORDER BY COALESCE(date_part('year', birth_date)::int, birth_year), display_name, id"
