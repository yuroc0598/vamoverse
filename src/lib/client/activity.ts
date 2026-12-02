"use client"
import { onLogged } from '@/lib/logger'
import { isEventName, screenOf, type ActivityKind, type Props } from '@/lib/activity'

type ClientKind = Exclude<ActivityKind, 'command' | 'event'>

interface Pending {
  kind: ClientKind
  name: string
  ts: number
  screen?: string
  durationMs?: number
  ok?: boolean
  code?: string
  requestId?: string
  props?: Props
}

const SESSION_KEY = 'vamo.activitySession'
const FLUSH_MS = 5000
const BATCH = 50
const TAP_LINK_MS = 3000
const LOG_URL = `${process.env.NEXT_PUBLIC_API_BASE_URL?.replace(/\/$/, '') ?? ''}/api/log`

const state: { queue: Pending[]; timer: ReturnType<typeof setTimeout> | null; off: boolean; session: string | null; tap: { id: string; at: number } | null; screen: { name: string; since: number } | null } = {
  queue: [], timer: null, off: false, session: null, tap: null, screen: null,
}

export function newId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID()
  const b = crypto.getRandomValues(new Uint8Array(16))
  b[6] = (b[6] & 0x0f) | 0x40
  b[8] = (b[8] & 0x3f) | 0x80
  const h = Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('')
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`
}

function session(): string {
  if (state.session) return state.session
  try {
    state.session = sessionStorage.getItem(SESSION_KEY) || newId()
    sessionStorage.setItem(SESSION_KEY, state.session)
  } catch {
    state.session = newId()
  }
  return state.session
}

function body(events: Pending[]): string {
  return JSON.stringify({ source: 'web', sessionId: session(), events })
}

function flushActivity(leaving = false): void {
  if (state.timer) clearTimeout(state.timer)
  state.timer = null
  if (state.off || !state.queue.length) return
  while (state.queue.length) {
    const events = state.queue.splice(0, BATCH)
    if (leaving && typeof navigator.sendBeacon === 'function') {
      navigator.sendBeacon(LOG_URL, new Blob([body(events)], { type: 'application/json' }))
      continue
    }
    fetch(LOG_URL, { method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'include', keepalive: true, body: body(events) })
      .then((res) => { if (res.status === 404) state.off = true })
      .catch(() => undefined)
  }
}

export function track(kind: ClientKind, name: string, extra: Omit<Pending, 'kind' | 'name' | 'ts'> = {}): void {
  if (state.off || typeof window === 'undefined' || !isEventName(name)) return
  state.queue.push({ kind, name, ts: Date.now(), screen: state.screen?.name, ...extra })
  if (state.queue.length >= BATCH) flushActivity()
  else if (!state.timer) state.timer = setTimeout(() => flushActivity(), FLUSH_MS)
}

export function trackScreen(path: string): void {
  const { screen, props } = screenOf(path)
  const now = Date.now()
  const before = state.screen
  state.screen = { name: screen, since: now }
  track('screen', 'screen', { screen, props, durationMs: before ? now - before.since : undefined })
}

export function trackTap(name: string, kind: 'tap' | 'submit' = 'tap'): void {
  const id = newId()
  state.tap = { id, at: Date.now() }
  track(kind, name, { requestId: id })
}

export function activityHeaders(requestId: string): Record<string, string> {
  const headers: Record<string, string> = { 'x-request-id': requestId, 'x-vamo-session': session(), 'x-vamo-app': 'web' }
  if (state.tap && Date.now() - state.tap.at <= TAP_LINK_MS) headers['x-vamo-action'] = state.tap.id
  return headers
}

if (typeof window !== 'undefined') {
  onLogged('activity', (_level, event) => track('error', event))
  window.addEventListener('pagehide', () => flushActivity(true))
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') flushActivity(true) })
}
