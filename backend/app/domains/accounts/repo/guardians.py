from app.domains.accounts.repo import players as players_repo

INSERT_JUNIOR = """INSERT INTO players (id, guardian_user_id, display_name, birth_date, birth_year, gender, utr_singles, utr_doubles, ntrp, wtn, utr_profile_id, tier, interests)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)"""

INSERT_CONSENT = "INSERT INTO guardian_consents (id, player_id, guardian_user_id, signature_name, ip) VALUES ($1, $2, $3, $4, $5)"

LOCK_PLAYER = "SELECT 1 FROM players WHERE id = $1 FOR UPDATE"

INVITED_BOOKINGS = "SELECT id FROM bookings WHERE player_id = $1 AND status = 'invited' ORDER BY created_at"

REMOVE_PLAYER = "UPDATE players SET removed_at = now(), avatar_url = NULL, updated_at = now() WHERE id = $1"

DELETE_PHOTOS = "DELETE FROM photos WHERE player_id = $1"

DELETE_GROUP_MEMBERS = "DELETE FROM student_group_members WHERE player_id = $1"

CONSENT_OF = """SELECT attested_at AS "attestedAt", verified_at AS "verifiedAt" FROM guardian_consents
     WHERE player_id = $1 AND revoked_at IS NULL"""

MARK_VERIFIED = """UPDATE guardian_consents SET verified_at = now(), verified_payment_id = $2
     WHERE guardian_user_id = $1 AND verified_at IS NULL AND revoked_at IS NULL"""


UPCOMING_SETTLING = f"SELECT {players_repo.upcoming_count_sql('$1')} AS n, {players_repo.settling_sql('$1')} AS settling"
