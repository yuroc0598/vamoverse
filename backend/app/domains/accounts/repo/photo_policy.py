def photo_user_ok_part(viewer: str) -> str:
    return (
        "(u.adult_confirmed_at IS NOT NULL AND u.onboarded_at IS NOT NULL AND u.deleted_at IS NULL\n"
        "  AND NOT EXISTS (SELECT 1 FROM user_blocks ub WHERE (ub.blocker_user_id = " + viewer + " AND ub.blocked_user_id = u.id)"
        " OR (ub.blocker_user_id = u.id AND ub.blocked_user_id = " + viewer + "))\n"
        "  AND NOT EXISTS (SELECT 1 FROM provider_blocks pb JOIN providers bp ON bp.id = pb.provider_id WHERE (bp.user_id = "
        + viewer
        + " AND pb.user_id = u.id)"
        " OR (bp.user_id = u.id AND pb.user_id = " + viewer + ")))"
    )
