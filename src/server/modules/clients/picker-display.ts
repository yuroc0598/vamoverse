export type PickerRoleLabel = 'Coach' | 'Student' | 'Parent' | 'Player'

export const pickerRatingNumbers = (r: { ntrp: unknown; utrSingles: unknown }): { ntrp: number | null; utr: number | null } => {
  const n = r.ntrp === null || r.ntrp === undefined ? NaN : Number(r.ntrp)
  const u = r.utrSingles === null || r.utrSingles === undefined ? NaN : Number(r.utrSingles)
  return { ntrp: Number.isFinite(n) ? n : null, utr: Number.isFinite(u) ? u : null }
}

export const PICKER_PROVIDER_SQL = (user: string) =>
  `EXISTS (SELECT 1 FROM providers pr WHERE pr.user_id = ${user})`

export const PICKER_GUARDIAN_SQL = (user: string) =>
  `EXISTS (SELECT 1 FROM players k WHERE k.guardian_user_id = ${user} AND k.removed_at IS NULL)`

export const PICKER_ROLE_SQL = (provider: string, junior: string, guardian: string, guardianLabel = "'Parent'", providerLabel = "'Coach'") =>
  `CASE WHEN ${provider} THEN ${providerLabel} WHEN ${junior} THEN 'Student' WHEN ${guardian} THEN ${guardianLabel} ELSE 'Player' END AS "roleLabel"`

export const PICKER_SELF_LEVEL_COLS = (alias = 'self') =>
  `"${alias}"."${alias}UtrSingles", "${alias}"."${alias}UtrDoubles", "${alias}"."${alias}Ntrp", "${alias}"."${alias}Wtn", "${alias}"."${alias}UtrProfileId", "${alias}"."${alias}Tier"`

export const PICKER_SELF_LEVEL_SQL = (user: string, alias = 'self') =>
  `LEFT JOIN LATERAL (SELECT sp.utr_singles AS "${alias}UtrSingles", sp.utr_doubles AS "${alias}UtrDoubles", sp.ntrp AS "${alias}Ntrp",
     sp.wtn AS "${alias}Wtn", sp.utr_profile_id AS "${alias}UtrProfileId", sp.tier AS "${alias}Tier"
   FROM players sp WHERE sp.user_id = ${user} AND sp.guardian_user_id IS NULL AND sp.removed_at IS NULL
   ORDER BY sp.created_at, sp.id LIMIT 1) ${alias} ON true`
