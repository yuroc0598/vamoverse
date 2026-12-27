import type { PackagePurchase } from '@/api/types.gen'

export interface PrepaidLine {
  id: string
  name: string
  providerName: string
  left: number
  total: number
  useBy: Date | null
}

export function prepaidLines(purchases: PackagePurchase[]): PrepaidLine[] {
  return purchases
    .filter((p) => p.status === 'active' && p.creditsTotal - p.creditsUsed > 0)
    .map((p) => ({ id: p.id, name: p.name, providerName: p.providerName, left: p.creditsTotal - p.creditsUsed, total: p.creditsTotal, useBy: p.expiresAt }))
    .sort((a, b) => (a.useBy?.getTime() ?? Infinity) - (b.useBy?.getTime() ?? Infinity) || a.name.localeCompare(b.name))
}
