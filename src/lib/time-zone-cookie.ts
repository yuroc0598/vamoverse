export const TIME_ZONE_COOKIE = 'tz'
export const SAVED_TIME_ZONE_COOKIE = 'tz_saved'
export const FALLBACK_TIME_ZONE = 'UTC'

export function readCookie(name: string): string | null {
  const raw = document.cookie.split('; ').find((c) => c.startsWith(`${name}=`))?.slice(name.length + 1)
  return raw ? decodeURIComponent(raw) : null
}

export function writeCookie(name: string, value: string): void {
  document.cookie = `${name}=${encodeURIComponent(value)}; path=/; max-age=31536000; samesite=lax`
}
