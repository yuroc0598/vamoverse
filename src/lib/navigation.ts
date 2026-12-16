const BASE = 'https://app.invalid'

export function safeNext(next: string | null | undefined, fallback = '/today'): string {
  if (typeof next !== 'string' || !next.startsWith('/') || /[\u0000- \\]/u.test(next)) return fallback
  let url: URL
  try { url = new URL(next, BASE) } catch { return fallback }
  if (url.origin !== BASE) return fallback
  const path = `${url.pathname}${url.search}${url.hash}`
  return path.startsWith('//') || path.startsWith('/\\') ? fallback : path
}

export function withPlayers(next: string, playerIds: string[]): string {
  if (!playerIds.length) return next
  const url = new URL(next, BASE)
  if (!/^\/(s|e)\//.test(url.pathname)) return next
  const kept = url.searchParams.get('players')?.split(',').filter(Boolean) ?? []
  url.searchParams.set('players', [...kept, ...playerIds].join(','))
  return `${url.pathname}${url.search}${url.hash}`
}
