import { matchAppRoute } from '@/lib/app-routes'
import { safeNext } from '@/lib/navigation'
import { appUrl } from './config'

export type ReturnStatus = 'paid' | 'card_saved' | 'cancelled' | 'done'

export function returnUrl(to: string, status: ReturnStatus): string {
  return `${appUrl()}/pay/return?status=${status}&to=${encodeURIComponent(to)}`
}

export function safeReturnPath(to: string | null | undefined): string {
  const path = safeNext(to)
  return matchAppRoute(path) ? path : '/today'
}

export function appLinkFor(path: string): string {
  return `vamoverse://${path.replace(/^\//, '')}`
}
