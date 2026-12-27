"use client"
import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { Check, X } from 'lucide-react'
import { Avatar } from '@/components/avatar'
import { sendRequest } from '@/lib/client/actions'
import {
  ATTENDANCE_CHANGED,
  attendanceMoneyLines,
  attendanceSaveLabel,
  attendanceSavedNotice,
  performAttendanceSave,
  type AttendanceData,
} from '@/lib/attendance'
import { cn } from '@/lib/utils'
import type { TodoItem } from '@/api/types.gen'

export function TodoAttendance({ item, attendance: initial, onChanged }: { item: TodoItem; attendance: AttendanceData; onChanged?: () => void }) {
  const router = useRouter()
  const [shown, setShown] = useState(initial)
  const [present, setPresent] = useState<Record<string, boolean>>(() => Object.fromEntries(initial.players.map((p) => [p.playerId, p.present])))
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  const players = shown.players.map((p) => ({ ...p, present: present[p.playerId] ?? true }))
  const saveAction = item.actions.find((a) => a.request)

  const toggle = (playerId: string) => {
    if (busy) return
    setPresent((prev) => ({ ...prev, [playerId]: !(prev[playerId] ?? true) }))
  }

  const save = async () => {
    if (busy || !saveAction?.request) return
    setBusy(true)
    try {
      const request = saveAction.request
      const outcome = await performAttendanceSave(shown, players, request.path, {
        post: (_path, body) => sendRequest({ method: request.method, path: request.path, body }),
        conflict: (current) => {
          setShown(current)
          setPresent(Object.fromEntries(current.players.map((p) => [p.playerId, p.present])))
          setNotice(ATTENDANCE_CHANGED)
        },
      })
      if (outcome === 'saved') {
        toast.success(attendanceSavedNotice(players))
        onChanged?.()
        router.refresh()
      }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Something went wrong.')
    } finally {
      setBusy(false)
    }
  }

  const lines = attendanceMoneyLines(players)
  return (
    <div>
      <div role="group" aria-label={`${item.title} attendance`} className="mt-2 flex flex-wrap gap-x-2 gap-y-2">
        {players.map((p) => {
          const here = p.present
          const first = p.name.trim().split(/\s+/)[0] ?? p.name
          return (
            <button key={p.playerId} type="button" aria-pressed={!here} aria-label={`${p.name}, ${here ? 'present' : 'absent'}`}
              onClick={() => toggle(p.playerId)} disabled={busy}
              className="flex min-h-[44px] min-w-[44px] flex-col items-center gap-1 focus-visible:outline focus-visible:outline-2 focus-visible:outline-emerald-pearl-emerald-green">
              <span className="relative">
                <span className={cn('block', !here && 'opacity-60')}>
                  <Avatar name={p.name} photoUrl={p.photoUrl} size={40} />
                </span>
                <span aria-hidden className={cn('absolute -bottom-1 -right-1 flex h-5 w-5 items-center justify-center rounded-full border-2 border-white', here ? 'bg-[#2E7D4F]' : 'bg-[#A7202D]')}>
                  {here ? <Check aria-hidden className="h-3 w-3 text-white" strokeWidth={3.5} /> : <X aria-hidden className="h-3 w-3 text-white" strokeWidth={3.5} />}
                </span>
              </span>
              <span className={cn('text-[12px] font-medium', here ? 'text-[#1D2124]' : 'text-[#A7202D] line-through')}>{first}</span>
            </button>
          )
        })}
      </div>
      {lines.length > 0 && (
        <div className="mt-2 space-y-1">
          {lines.map((line, i) => (
            <p key={i} className="text-[14px] font-semibold text-[#1D2124]">{line}</p>
          ))}
        </div>
      )}
      {notice && <p role="alert" className="mt-2 rounded-[8px] bg-[#FFF1CF] px-2 py-1 text-[13px] font-medium text-[#5A3A00]">{notice}</p>}
      <div className="mt-2">
        <button type="button" disabled={busy || !saveAction} onClick={() => void save()} data-todo-action="save"
          className={cn('flex min-h-[44px] items-center focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-pearl-emerald-green', (busy || !saveAction) && 'opacity-60')}>
          <span className="flex h-9 items-center rounded-full bg-[#4F7463] px-4 text-[15px] font-semibold text-white">{attendanceSaveLabel(players)}</span>
        </button>
      </div>
    </div>
  )
}
