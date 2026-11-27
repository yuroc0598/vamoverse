const BASE = 'https://app.invalid'

export function safeNext(next: string | null | undefined, fallback = '/today'): string {
  if (!next || !next.startsWith('/') || /[\u0000- \\]/.test(next)) return fallback
  let url: URL
  try { url = new URL(next, BASE) } catch { return fallback }
  if (url.origin !== BASE) return fallback
  const path = `${url.pathname}${url.search}${url.hash}`
  return path.startsWith('//') || path.startsWith('/\\') ? fallback : path
}
