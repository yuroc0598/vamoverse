export interface PaidMethod { method: 'venmo' | 'zelle' | 'card' | 'cash'; on: boolean; summary: string; hasQr: boolean }
export interface PaidSource { venmoQr: string | null; zelleQr: string | null; methods: PaidMethod[] }

export interface PaidRow { id: PaidMethod['method']; title: string; summary: string; on: boolean; qr: string | null }

export const PAID_TITLES = { venmo: 'Venmo', zelle: 'Zelle', card: 'Card', cash: 'Cash at court' } as const
const SUBTITLE_TITLES = { venmo: 'Venmo', zelle: 'Zelle', card: 'Card', cash: 'Cash' } as const
export const SHARED_EDIT_METHODS: readonly PaidMethod['method'][] = ['venmo', 'zelle']

const supported = (m: { method: string }): m is PaidMethod => m.method in PAID_TITLES

export function paidRows(paid: PaidSource): PaidRow[] {
  return paid.methods.filter(supported).map((m) => {
    const raw = m.method === 'venmo' ? paid.venmoQr : m.method === 'zelle' ? paid.zelleQr : null
    return { id: m.method, title: PAID_TITLES[m.method], summary: m.summary, on: m.on, qr: m.hasQr && raw ? raw : null }
  })
}

export function paidSubtitle(paid: Pick<PaidSource, 'methods'> | null, none: string): string | null {
  if (!paid) return null
  const on = paid.methods.filter(supported).filter((m) => m.on).map((m) => SUBTITLE_TITLES[m.method])
  return on.length ? on.join(' · ') : none
}

export const showsSharedEdit = (rows: PaidRow[]): boolean => rows.some((r) => SHARED_EDIT_METHODS.includes(r.id))
