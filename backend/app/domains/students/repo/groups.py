REQUIRE_STUDENTS_SQL = (
    "SELECT c.player_id AS id FROM clients c JOIN players p ON p.id = c.player_id"
    " WHERE c.provider_id = $1 AND c.status = 'active' AND p.removed_at IS NULL AND c.player_id = ANY($2::text[])"
)

REQUIRE_GROUP_SQL = "SELECT 1 FROM student_groups WHERE id = $1 AND provider_id = $2"

INSERT_GROUP_SQL = "INSERT INTO student_groups (id, provider_id, name) VALUES ($1, $2, $3)"

INSERT_GROUP_MEMBERS_SQL = "INSERT INTO student_group_members (group_id, player_id) SELECT $1, unnest($2::text[])"

RENAME_GROUP_SQL = "UPDATE student_groups SET name = $2 WHERE id = $1"

RENAME_GROUP_THREAD_SQL = "UPDATE conversations SET title = $2 WHERE group_id = $1"

DELETE_GROUP_SQL = "DELETE FROM student_groups WHERE id = $1"

ADD_GROUP_MEMBERS_SQL = (
    "INSERT INTO student_group_members (group_id, player_id) SELECT $1, unnest($2::text[]) ON CONFLICT (group_id, player_id) DO UPDATE SET added_at = now()"
)

REMOVE_GROUP_MEMBERS_SQL = "DELETE FROM student_group_members WHERE group_id = $1 AND player_id = ANY($2::text[])"
