import { ApiError } from '@/lib/api'

export const GROUP_REPORT_REASONS = ['spam', 'harassment', 'other'] as const
export type GroupReportReason = (typeof GROUP_REPORT_REASONS)[number]

export type GroupReportOutcome = 'saved' | 'retryable' | 'signIn' | 'refused' | 'unknown'

export type GroupReportSend = (input: { threadId: string; reason: GroupReportReason }) => Promise<unknown>

const DEFINITE: Record<string, number> = { bad_request: 400, invalid_input: 422, unauthorized: 401, forbidden: 403, not_found: 404, rate_limited: 429 }

export function classifyGroupReportError(error: unknown): GroupReportOutcome {
  if (!(error instanceof ApiError)) return 'unknown'
  if (DEFINITE[error.code] !== error.status) return 'unknown'
  if (error.status === 429) return 'retryable'
  if (error.status === 401) return 'signIn'
  return 'refused'
}

export function groupReportSaved(data: unknown): boolean {
  if (data === undefined) return true
  if (typeof data !== 'object' || data === null) return false
  const body = data as Record<string, unknown>
  return body.reported === true && typeof body.alreadyReported === 'boolean'
}

export async function submitGroupReport(send: GroupReportSend, threadId: string, reason: GroupReportReason): Promise<GroupReportOutcome> {
  try {
    return groupReportSaved(await send({ threadId, reason })) ? 'saved' : 'unknown'
  } catch (error) {
    return classifyGroupReportError(error)
  }
}

export interface GroupReportEffects { dispatch: boolean; toast: boolean; push: boolean; refresh: boolean }

export function groupReportEffects(outcome: GroupReportOutcome, current: boolean): GroupReportEffects {
  return { dispatch: current, toast: current && outcome === 'saved', push: current && outcome === 'saved', refresh: current && (outcome === 'refused' || outcome === 'signIn') }
}

export interface ViewGate {
  advance: () => void
  capture: () => () => boolean
}

export function createViewGate(): ViewGate {
  let generation = 0
  return {
    advance: () => { generation += 1 },
    capture: () => {
      const seen = generation
      return () => generation === seen
    },
  }
}

export interface GroupReportSink {
  result: (outcome: GroupReportOutcome) => void
  toast: () => void
  push: () => void
  refresh: () => void
}

export async function settleGroupReport(send: GroupReportSend, threadId: string, reason: GroupReportReason, isCurrent: () => boolean, sink: GroupReportSink): Promise<GroupReportOutcome> {
  const outcome = await submitGroupReport(send, threadId, reason)
  const effects = groupReportEffects(outcome, isCurrent())
  if (effects.dispatch) sink.result(outcome)
  if (effects.toast) sink.toast()
  if (effects.push) sink.push()
  if (effects.refresh) sink.refresh()
  return outcome
}

export type GroupReportNotice = 'retryable' | 'refused' | 'unknown'

export interface GroupReportState {
  reason: GroupReportReason | null
  returnTo: GroupReportReason | null
  confirming: boolean
  sending: boolean
  done: boolean
  held: boolean
  notice: GroupReportNotice | null
}

export type GroupReportAction =
  | { type: 'choose'; reason: GroupReportReason }
  | { type: 'back' }
  | { type: 'send' }
  | { type: 'result'; outcome: GroupReportOutcome }
  | { type: 'verified' }

export const initialGroupReportState: GroupReportState = { reason: null, returnTo: null, confirming: false, sending: false, done: false, held: false, notice: null }

export const groupReportLocked = (state: GroupReportState): boolean => state.notice === 'unknown' || state.done || state.held

export const canSendGroupReport = (state: GroupReportState): boolean => state.confirming && !state.sending && state.reason !== null && !groupReportLocked(state)

export function groupReportReducer(state: GroupReportState, action: GroupReportAction): GroupReportState {
  if (action.type === 'choose') {
    if (state.sending || groupReportLocked(state)) return state
    return { ...state, reason: action.reason, returnTo: action.reason, confirming: true, notice: null }
  }
  if (action.type === 'back') {
    if (state.sending || !state.confirming) return state
    return { ...state, reason: null, confirming: false }
  }
  if (action.type === 'send') {
    return canSendGroupReport(state) ? { ...state, sending: true } : state
  }
  if (action.type === 'verified') return state.held && !state.sending ? { ...state, held: false } : state
  if (!state.sending) return state
  if (action.outcome === 'saved') return { ...state, sending: false, confirming: false, reason: null, done: true, notice: null }
  const notice: GroupReportNotice = action.outcome === 'retryable' ? 'retryable' : action.outcome === 'unknown' ? 'unknown' : 'refused'
  return { ...state, sending: false, confirming: false, reason: null, notice, held: notice === 'refused' }
}
