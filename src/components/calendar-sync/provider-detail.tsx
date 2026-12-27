"use client"
import { useEffect, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { CalendarDays, ChevronRight, Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { ApiError } from '@/lib/api'
import { CALENDAR_COPY } from '@/lib/format'
import {
  claimOnce,
  connectedLabel,
  goneNote,
  notSetupNote,
  problemCopy,
  signInAgain,
  SYNC_COPY,
  type ProviderConnection,
  type SyncCalendar,
  type SyncProvider,
  type SyncSource,
  type SyncTicket,
} from '@/lib/calendar-sync'
import { serverSyncSource } from '@/components/calendar-sync/source'

type View =
  | { kind: 'loading' }
  | { kind: 'problem'; sentence: string }
  | { kind: 'choose_failed' }
  | { kind: 'load_failed' }
  | { kind: 'permission' }
  | { kind: 'list'; calendars: SyncCalendar[]; active: string | null }

export function ProviderDetail({ provider, title, grant, problem, row, source = serverSyncSource }: {
  provider: SyncProvider
  title: string
  grant: string | null
  problem: string | null
  row: ProviderConnection | null
  source?: SyncSource
}) {
  const router = useRouter()
  const [view, setView] = useState<View>(problem ? { kind: 'problem', sentence: problemCopy(problem) } : { kind: 'loading' })
  const [attempt, setAttempt] = useState(0)
  const [leaving, setLeaving] = useState(false)
  const [choosing, setChoosing] = useState<string | null>(null)
  const ticket = useRef<SyncTicket | null>(null)

  const noKeys = !problem && row !== null && !row.available

  useEffect(() => {
    if (problem || noKeys) return
    let on = true
    const run = async () => {
      try {
        if (grant) await claimOnce(ticket, source, provider, grant)
        const calendars = await source.calendars(provider)
        if (on) setView({ kind: 'list', calendars, active: row?.state === 'connected' ? row.calendarName ?? null : null })
      } catch (error) {
        if (!on) return
        const reason = error instanceof ApiError ? error.reason : undefined
        if (reason === 'grant_expired') setView({ kind: 'problem', sentence: SYNC_COPY.expired })
        else if (reason === 'grant_other_account') setView({ kind: 'problem', sentence: SYNC_COPY.denied })
        else if (reason === 'needs_permission') setView({ kind: 'permission' })
        else setView({ kind: 'load_failed' })
      }
    }
    void run()
    return () => {
      on = false
    }
  }, [provider, grant, problem, noKeys, row, source, attempt])

  const again = async () => {
    setLeaving(true)
    try {
      const answer = await source.authorize(provider)
      window.location.assign(answer.authorizeUrl)
    } catch (error) {
      setLeaving(false)
      toast.error(error instanceof Error ? error.message : 'Something went wrong.')
    }
  }

  const pick = async (ref: string) => {
    setChoosing(ref)
    try {
      await source.choose(provider, ref)
      toast.success(SYNC_COPY.connectedToast)
      router.push('/settings/calendar')
    } catch (error) {
      setChoosing(null)
      const reason = error instanceof ApiError ? error.reason : undefined
      if (reason === 'needs_permission') {
        setView({ kind: 'permission' })
        return
      }
      if (reason === 'calendar_gone') {
        setView({ kind: 'loading' })
        setAttempt((count) => count + 1)
        return
      }
      setView({ kind: 'choose_failed' })
    }
  }

  if (noKeys) {
    return (
      <div className="space-y-4">
        <p className="text-[13px] text-muted-foreground">{notSetupNote(title)}</p>
      </div>
    )
  }

  if (view.kind === 'loading') {
    return <div aria-busy="true" className="space-y-4" />
  }

  if (view.kind === 'problem' || view.kind === 'choose_failed') {
    return (
      <div className="space-y-4">
        <p className="text-[13px] text-muted-foreground">{view.kind === 'problem' ? view.sentence : SYNC_COPY.failed}</p>
        <div className="flex flex-wrap gap-2">
          {view.kind === 'problem'
            ? <Button disabled={leaving} onClick={() => void again()}>{SYNC_COPY.tryAgain}</Button>
            : <Button onClick={() => { setView({ kind: 'loading' }); setAttempt((count) => count + 1) }}>{SYNC_COPY.tryAgain}</Button>}
        </div>
      </div>
    )
  }

  if (view.kind === 'load_failed') {
    return (
      <div className="space-y-4">
        <p className="text-[13px] text-muted-foreground">{SYNC_COPY.loadFailed}</p>
        <div className="flex flex-wrap gap-2">
          <Button onClick={() => { setView({ kind: 'loading' }); setAttempt((count) => count + 1) }}>{SYNC_COPY.tryAgain}</Button>
        </div>
      </div>
    )
  }

  if (view.kind === 'permission') {
    return (
      <div className="space-y-4">
        <p className="text-[13px] text-muted-foreground">{signInAgain(row?.calendarName ?? '')}</p>
        <div className="flex flex-wrap gap-2">
          <Button disabled={leaving} onClick={() => void again()}>{CALENDAR_COPY.connect}</Button>
        </div>
      </div>
    )
  }

  const gone = row?.state === 'calendar_gone' && row.calendarName ? goneNote(title, row.calendarName) : null

  return (
    <div className="space-y-4">
      <p className="text-[13px] text-muted-foreground">{gone ?? SYNC_COPY.promise}</p>
      {view.calendars.length === 0 ? (
        <p className="text-[13px] text-muted-foreground">{SYNC_COPY.noCalendars}</p>
      ) : (
        <ul className="divide-y rounded-xl border bg-white">
          {view.calendars.map((calendar) => (
            <li key={calendar.ref}>
              <button
                type="button"
                disabled={choosing !== null}
                onClick={() => void pick(calendar.ref)}
                className="flex min-h-[54px] w-full items-center gap-3 p-4 text-left"
              >
                <CalendarDays className="h-5 w-5 shrink-0 text-muted-foreground" aria-hidden />
                <span className="min-w-0 flex-1 truncate text-[17px] font-medium">{calendar.name}</span>
                {choosing === calendar.ref
                  ? <Loader2 className="h-4 w-4 shrink-0 animate-spin text-muted-foreground" aria-hidden />
                  : <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />}
              </button>
            </li>
          ))}
        </ul>
      )}
      {view.active && <p className="text-[13px] text-muted-foreground">{connectedLabel(view.active)}</p>}
    </div>
  )
}
