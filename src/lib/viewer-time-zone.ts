import { cache } from 'react'
import { cookies } from 'next/headers'
import { isValidTimeZone } from '@/lib/time'
import { FALLBACK_TIME_ZONE, TIME_ZONE_COOKIE } from '@/lib/time-zone-cookie'
import { currentActor } from '@/web/session'
import { ask } from '@/web/ask'
import { getAccount } from '@/api/sdk.gen'

const accountTimeZone = cache(async (): Promise<string | null> => {
  const actor = await currentActor().catch(() => null)
  if (!actor) return null
  return (await ask(getAccount, {}).catch(() => null))?.timezone ?? null
})

export async function viewerTimeZone(...pageZones: (string | null | undefined)[]): Promise<string> {
  const saved = (await cookies()).get(TIME_ZONE_COOKIE)?.value
  const valid = (zone: string | null | undefined): zone is string => Boolean(zone) && isValidTimeZone(zone!)
  if (valid(saved)) return saved
  const account = await accountTimeZone()
  if (valid(account)) return account
  return pageZones.find(valid) ?? FALLBACK_TIME_ZONE
}
