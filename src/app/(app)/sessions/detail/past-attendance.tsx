"use client"
import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { ClipboardCheck } from 'lucide-react'
import { toast } from 'sonner'
import { Avatar } from '@/components/avatar'
import { EP } from '@/components/emerald/styles'
import { sendRequest } from '@/lib/client/actions'
import { ApiError } from '@/lib/api'
import { ATTENDANCE_CHANGED, attendanceMoneyLines, isAttendanceData } from '@/lib/attendance'
import { CONFIRM_COPY, SESSIONS_COPY as C } from '@/lib/format'
import { cn } from '@/lib/utils'

export interface PastAttendancePlayer {
  bookingId: string
  playerId: string | null
  playerName: string
  photoUrl: string | null
  absent: boolean
  ifAbsentText: string | null
}

type FreshFacts = { version: string; players: { bookingId: string; came: boolean | null; ifAbsent: { text: string } | null }[] }

export function PastAttendance({ sessionId, version, players, recorded, came, defaultOpen = false }: { sessionId: string; version: string | null; players: PastAttendancePlayer[]; recorded: boolean; came: number; defaultOpen?: boolean }) {
  const router = useRouter()
  const [open, setOpen] = useState(defaultOpen)
  const [absent, setAbsent] = useState<string[]>(() => players.filter((p) => p.absent).map((p) => p.bookingId))
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  const [facts, setFacts] = useState<{ version: string | null; lines: Record<string, string | null> }>(() => ({
    version, lines: Object.fromEntries(players.map((p) => [p.bookingId, p.ifAbsentText])),
  }))
  const marked = players.filter((p) => absent.includes(p.bookingId))
  const lines = attendanceMoneyLines(marked.map((p) => ({
    playerId: p.playerId ?? p.bookingId, name: p.playerName, photoUrl: p.photoUrl, present: false,
    ifAbsent: facts.lines[p.bookingId] ? { text: facts.lines[p.bookingId]! } : null,
  })))
  const save = async (playerIds: string[]) => {
    if (busy) return
    setBusy(true)
    setNotice(null)
    try {
      const answer = (await sendRequest({
        method: 'POST', path: `/v1/coach/sessions/${sessionId}/everyone-came`,
        body: { version: facts.version ?? undefined, absentPlayerIds: playerIds, pastPage: true },
      })) as { message?: string } | null
      toast.success(typeof answer?.message === 'string' ? answer.message : CONFIRM_COPY.done)
      setOpen(false)
      router.refresh()
    } catch (error) {
      if (error instanceof ApiError && error.status === 409 && isAttendanceData(error.details)) {
        const fresh = error.details as unknown as FreshFacts
        setFacts({ version: fresh.version, lines: Object.fromEntries(fresh.players.map((p) => [p.bookingId, p.ifAbsent?.text ?? null])) })
        setAbsent(players.filter((p) => fresh.players.some((f) => f.bookingId === p.bookingId && f.came === false)).map((p) => p.bookingId))
        setNotice(error.reason === 'money_returned' ? error.message : ATTENDANCE_CHANGED)
      } else {
        toast.error(error instanceof Error ? error.message : 'Something went wrong.')
      }
    } finally {
      setBusy(false)
    }
  }
  if (!open) {
    return (
      <section aria-label={C.attendance} className="space-y-2">
        {!recorded && <p className={cn('text-[0.95rem]', EP.text.title)}>{C.attendanceMissing}</p>}
        {recorded && <p className={cn('text-[0.95rem]', EP.text.title)}>{C.savedAttendance.replace('{came}', String(came)).replace('{total}', String(players.length))}</p>}
        <button type="button" onClick={() => setOpen(true)}
          className="flex min-h-11 w-full items-center justify-center gap-2 rounded-[10px] bg-[#E8F6EF] px-4 text-[15px] font-semibold text-emerald-pearl-emerald-green">
          <ClipboardCheck aria-hidden className="h-5 w-5" />{C.attendance}
        </button>
      </section>
    )
  }
  return (
    <section aria-label={C.attendance} className="space-y-2">
      <h2 className={cn('text-xs font-bold uppercase tracking-wide', EP.text.secondary)}>{C.attendance}</h2>
      <p className={cn('text-[0.95rem]', EP.text.title)}>{C.selectAbsent}</p>
      <ul className="space-y-1">
        {players.map((p) => (
          <li key={p.bookingId}>
            <label className="flex min-h-11 cursor-pointer items-center gap-3">
              <input type="checkbox" checked={absent.includes(p.bookingId)} disabled={busy || p.playerId == null}
                onChange={() => setAbsent((now) => (now.includes(p.bookingId) ? now.filter((b) => b !== p.bookingId) : [...now, p.bookingId]))}
                className="h-5 w-5 shrink-0 accent-emerald-pearl-emerald-green" />
              <Avatar name={p.playerName} photoUrl={p.photoUrl} size={28} />
              <span className={cn('text-[0.95rem]', EP.text.title)}>{p.playerName}</span>
            </label>
          </li>
        ))}
      </ul>
      {lines.length > 0 && (
        <div className="space-y-1">
          {lines.map((line, i) => (
            <p key={i} className="text-[14px] font-semibold text-[#1D2124]">{line}</p>
          ))}
        </div>
      )}
      {notice && <p role="alert" className="rounded-[8px] bg-[#FFF1CF] px-2 py-1 text-[13px] font-medium text-[#5A3A00]">{notice}</p>}
      <div className="flex gap-2">
        <button type="button" disabled={busy} onClick={() => void save(marked.flatMap((p) => (p.playerId ? [p.playerId] : [])))}
          className="inline-flex min-h-11 flex-1 items-center justify-center rounded-[10px] bg-emerald-pearl-emerald-green px-4 text-sm font-semibold text-white disabled:opacity-50">{C.saveAttendance}</button>
        <button type="button" disabled={busy} onClick={() => void save([])}
          className="inline-flex min-h-11 flex-1 items-center justify-center rounded-[10px] border border-emerald-pearl-jade-mint/30 bg-white px-4 text-sm font-semibold text-emerald-pearl-text-on-white disabled:opacity-50">{C.everyoneCame}</button>
      </div>
    </section>
  )
}
