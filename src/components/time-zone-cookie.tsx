"use client"
import { useEffect } from 'react'
import { useRouter } from 'next/navigation'
import { send } from '@/lib/client/actions'
import { updateAccount } from '@/api/sdk.gen'
import { SAVED_TIME_ZONE_COOKIE, TIME_ZONE_COOKIE, readCookie, writeCookie } from '@/lib/time-zone-cookie'

const browserZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || null

export function TimeZoneCookie() {
  const router = useRouter()
  useEffect(() => {
    const zone = browserZone()
    if (!zone || readCookie(TIME_ZONE_COOKIE) === zone) return
    writeCookie(TIME_ZONE_COOKIE, zone)
    router.refresh()
  }, [router])
  return null
}

export function SaveTimeZone({ userId }: { userId: string }) {
  useEffect(() => {
    const zone = browserZone()
    const saved = `${userId}:${zone}`
    if (!zone || readCookie(SAVED_TIME_ZONE_COOKIE) === saved) return
    send(updateAccount, { body: { timezone: zone } }).then(() => writeCookie(SAVED_TIME_ZONE_COOKIE, saved), () => undefined)
  }, [userId])
  return null
}
