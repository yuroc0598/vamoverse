import { cookies } from 'next/headers'
import { isValidTimeZone } from '@/lib/time'
import { FALLBACK_TIME_ZONE, TIME_ZONE_COOKIE } from '@/lib/time-zone-cookie'

export async function viewerTimeZone(...fallbacks: (string | null | undefined)[]): Promise<string> {
  const saved = (await cookies()).get(TIME_ZONE_COOKIE)?.value
  return [saved, ...fallbacks].find((zone): zone is string => Boolean(zone) && isValidTimeZone(zone!)) ?? FALLBACK_TIME_ZONE
}
