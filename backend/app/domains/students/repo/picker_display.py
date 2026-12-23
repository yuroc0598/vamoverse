def picker_provider_sql(user: str) -> str:
    return f"EXISTS (SELECT 1 FROM providers pr WHERE pr.user_id = {user})"


def picker_guardian_sql(user: str) -> str:
    return f"EXISTS (SELECT 1 FROM players k WHERE k.guardian_user_id = {user} AND k.removed_at IS NULL)"


def picker_role_sql(provider: str, junior: str, guardian: str, guardian_label: str | None = None, provider_label: str | None = None) -> str:
    coach = provider_label if provider_label is not None else "'Coach'"
    parent = guardian_label if guardian_label is not None else "'Parent'"
    return f"CASE WHEN {provider} THEN {coach} WHEN {junior} THEN 'Student' WHEN {guardian} THEN {parent} ELSE 'Player' END AS \"roleLabel\""


def picker_self_level_sql(user: str, alias: str = "self") -> str:
    return (
        f'LEFT JOIN LATERAL (SELECT sp.utr_singles AS "{alias}UtrSingles", sp.utr_doubles AS "{alias}UtrDoubles", sp.ntrp AS "{alias}Ntrp",\n'
        f'     sp.wtn AS "{alias}Wtn", sp.utr_profile_id AS "{alias}UtrProfileId", sp.tier AS "{alias}Tier"\n'
        f"   FROM players sp WHERE sp.user_id = {user} AND sp.guardian_user_id IS NULL AND sp.removed_at IS NULL\n"
        f"   ORDER BY sp.created_at, sp.id LIMIT 1) {alias} ON true"
    )


def picker_self_level_cols(alias: str = "self") -> str:
    return (
        f'"{alias}"."{alias}UtrSingles", "{alias}"."{alias}UtrDoubles", "{alias}"."{alias}Ntrp",'
        f' "{alias}"."{alias}Wtn", "{alias}"."{alias}UtrProfileId", "{alias}"."{alias}Tier"'
    )
