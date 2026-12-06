export function adultGroupsCreationEnabled(env: Record<string, string | undefined> = process.env): boolean {
  const value = env.ADULT_GROUPS_ENABLED?.trim().toLowerCase()
  return value === '1' || value === 'true'
}
