'use client'
import { useEffect } from 'react'
import type { CalendarTypeKey } from './calendar-scope'

const calKeyOf = () => {
  const q = new URLSearchParams(window.location.search)
  return `${window.location.pathname}?view=${q.get('view') ?? ''}&type=${q.get('type') ?? ''}`
}

const restoreCalendarScroll = () => {
  try {
    const saved = JSON.parse(sessionStorage.getItem('vv-cal-scroll') ?? 'null') as { key: string; y: number } | null
    if (saved && saved.key === calKeyOf()) {
      sessionStorage.removeItem('vv-cal-scroll')
      requestAnimationFrame(() => requestAnimationFrame(() => window.scrollTo(0, saved.y)))
    }
  } catch { /* private mode */ }
}

export function backReturnOf(navigationType: string, destPath: string, sourceSearch: string): boolean {
  if (navigationType === 'traverse') return true
  if ((navigationType === 'push' || navigationType === 'replace') && destPath === '/calendar') {
    try {
      const from = new URLSearchParams(sourceSearch.startsWith('?') ? sourceSearch.slice(1) : sourceSearch).get('from')
      return !!from && from.startsWith('/calendar')
    } catch { return false }
  }
  return false
}

let backArmed = false
let backWired = false

const wireBackReturn = () => {
  if (backWired || typeof window === 'undefined') return
  backWired = true
  window.addEventListener('popstate', () => { backArmed = true })
  const nav = (window as unknown as { navigation?: { addEventListener: (t: string, f: (e: { navigationType?: string; destination?: { url?: string } }) => void) => void } }).navigation
  nav?.addEventListener('navigate', (e) => {
    try {
      const dest = new URL(e.destination?.url ?? '', window.location.origin)
      if (backReturnOf(e.navigationType ?? '', dest.pathname, window.location.search)) backArmed = true
    } catch { /* unreadable */ }
  })
}

export function useCalendarBackRestore() {
  useEffect(() => {
    wireBackReturn()
    if (backArmed) {
      backArmed = false
      restoreCalendarScroll()
    }
  }, [])
}

export function CalendarBackRestore() {
  useCalendarBackRestore()
  return null
}

export const saveCalendarScroll = () => {
  try { sessionStorage.setItem('vv-cal-scroll', JSON.stringify({ key: calKeyOf(), y: window.scrollY })) } catch { /* private mode */ }
}

export function withFromType(path: string, type: CalendarTypeKey): string {
  if (type === 'all' || !path.includes('from=')) return path
  try {
    const cut = path.indexOf('?')
    const q = new URLSearchParams(cut < 0 ? '' : path.slice(cut + 1))
    const from = q.get('from')
    if (!from || !from.startsWith('/calendar')) return path
    const fcut = from.indexOf('?')
    const fq = new URLSearchParams(fcut < 0 ? '' : from.slice(fcut + 1))
    fq.set('type', type)
    q.set('from', `${fcut < 0 ? from : from.slice(0, fcut)}?${fq.toString()}`)
    return `${cut < 0 ? path : path.slice(0, cut)}?${q.toString()}`
  } catch { return path }
}
