from typing import Literal


def connected_sql(viewer: str, target: str) -> str:
    return f"EXISTS (SELECT 1 FROM connections cn WHERE (cn.user_a = {viewer} AND cn.user_b = {target}) OR (cn.user_b = {viewer} AND cn.user_a = {target}))"


def channel_sql(viewer: str, col: Literal["find_visibility", "name_searchable", "find_by_username", "find_by_phone", "find_by_email"]) -> str:
    return f"(CASE u.{col} WHEN 'everyone' THEN true WHEN 'connections' THEN {connected_sql(viewer, 'u.id')} ELSE false END)"


def visible_sql(viewer: str, target: str) -> str:
    return (
        "(\n"
        f"  NOT EXISTS (SELECT 1 FROM user_blocks ub WHERE (ub.blocker_user_id = {viewer} AND ub.blocked_user_id = {target}) "
        f"OR (ub.blocker_user_id = {target} AND ub.blocked_user_id = {viewer}))\n"
        "  AND NOT EXISTS (SELECT 1 FROM provider_blocks pb JOIN providers bp ON bp.id = pb.provider_id\n"
        f"    WHERE (bp.user_id = {viewer} AND pb.user_id = {target}) OR (bp.user_id = {target} AND pb.user_id = {viewer}))\n"
        f"  AND (SELECT CASE fu.find_visibility WHEN 'everyone' THEN true WHEN 'connections' THEN {connected_sql(viewer, target)} ELSE false END\n"
        f"    FROM users fu WHERE fu.id = {target}))"
    )


def blocks_sql(viewer: str, target: str) -> str:
    return (
        "(\n"
        f"  NOT EXISTS (SELECT 1 FROM user_blocks ub WHERE (ub.blocker_user_id = {viewer} AND ub.blocked_user_id = {target}) "
        f"OR (ub.blocker_user_id = {target} AND ub.blocked_user_id = {viewer}))\n"
        "  AND NOT EXISTS (SELECT 1 FROM provider_blocks pb JOIN providers bp ON bp.id = pb.provider_id\n"
        f"    WHERE (bp.user_id = {viewer} AND pb.user_id = {target}) OR (bp.user_id = {target} AND pb.user_id = {viewer})))"
    )


ADULT_VISIBLE_WHERE = (
    "u.id = $2 AND u.id <> $1 AND u.onboarded_at IS NOT NULL AND u.deleted_at IS NULL AND u.adult_confirmed_at IS NOT NULL\n"
    "       AND (NOT u.setup_open OR (pr.id IS NOT NULL AND u.display_name <> 'Player'))\n"
    "       AND ($3::boolean OR pr.id IS NOT NULL OR u.plays_tennis)\n"
    f"       AND {visible_sql('$1', 'u.id')}"
)

CAN_SEE_SQL = f"SELECT 1 WHERE {visible_sql('$1', '$2')}"

PHONE_CONNECTED_SQL = f"SELECT 1 WHERE {connected_sql('$1', '$2')}"

ADULT_VISIBLE_USERS_SQL = (
    'SELECT u.id AS "userId" FROM users u LEFT JOIN providers pr ON pr.user_id = u.id\n'
    "     WHERE u.id = ANY($2::text[]) AND u.id <> $1 AND u.onboarded_at IS NOT NULL AND u.deleted_at IS NULL AND u.adult_confirmed_at IS NOT NULL\n"
    "       AND (NOT u.setup_open OR (pr.id IS NOT NULL AND u.display_name <> 'Player'))\n"
    "       AND ($3::boolean OR pr.id IS NOT NULL OR u.plays_tennis)\n"
    f"       AND {visible_sql('$1', 'u.id')}"
)
