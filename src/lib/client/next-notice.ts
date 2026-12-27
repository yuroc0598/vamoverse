const KEY = 'vv-next-notice'

export interface NextNotice {
  text: string
  kind: 'success' | 'error'
}

export function keepNoticeForNextPage(notice: NextNotice): void {
  try { sessionStorage.setItem(KEY, JSON.stringify(notice)) } catch { /* private mode */ }
}

export function takeNoticeFromLastPage(): NextNotice | null {
  try {
    const raw = sessionStorage.getItem(KEY)
    if (!raw) return null
    sessionStorage.removeItem(KEY)
    const kept = JSON.parse(raw) as Partial<NextNotice> | null
    if (!kept || typeof kept.text !== 'string' || !kept.text) return null
    return { text: kept.text, kind: kept.kind === 'error' ? 'error' : 'success' }
  } catch {
    return null
  }
}
