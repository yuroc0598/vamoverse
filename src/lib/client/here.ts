"use client"
import { usePathname, useSearchParams } from 'next/navigation'

export function useHere(): string {
  const path = usePathname()
  const query = useSearchParams().toString()
  return query ? `${path}?${query}` : path
}

export const familyHref = (next: string, anchor: string) => `/settings/family?next=${encodeURIComponent(next)}#${anchor}`
