"use client"
import { useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { ApiError } from '@/lib/api'
import { send } from '@/lib/client/actions'
import { newId } from '@/lib/client/activity'
import { cancelCoachSession } from '@/lib/moves-api'
import { MOVE_REASON_LABELS, coachCancelButton, dayText } from '@/lib/move-format'
import { ReasonPicker } from '@/components/move-change'

const COACH_REASONS = ['court_availability', 'weather', 'sick', 'injury', 'work_school', 'other']

export function CoachCancelSession({ sessionId, sessionKind, startsAt, timeZone, noun, cancelConfirm, reasonNeeded, onDone }: {
  sessionId: string; sessionKind: string; startsAt: string; timeZone: string; noun: string; cancelConfirm: string | null; reasonNeeded: boolean; onDone: () => void
}) {
  const [asking, setAsking] = useState(false)
  const [reasonKey, setReasonKey] = useState<string | null>(null)
  const [note, setNote] = useState('')
  const [missing, setMissing] = useState(false)
  const [sending, setSending] = useState(false)

  async function cancel() {
    if (reasonNeeded && !reasonKey) {
      setMissing(true)
      return
    }
    setSending(true)
    try {
      const res = await send(cancelCoachSession, { path: { sessionId }, body: { reason: note || null, ...(reasonKey ? { reasonKey, note: note || null } : {}) } }, newId())
      toast.success(res.message)
      setAsking(false)
      onDone()
    } catch (error) {
      if (error instanceof ApiError && error.code === 'unprocessable') setMissing(true)
      else toast.error(error instanceof Error ? error.message : 'Something went wrong.')
    } finally {
      setSending(false)
    }
  }

  if (!asking) {
    return (
      <Button variant="destructive" disabled={sending} onClick={() => setAsking(true)}>
        {`Cancel this ${noun}`}
      </Button>
    )
  }
  return (
    <div className="space-y-3 rounded-xl bg-red-50 p-4">
      {cancelConfirm && <p className="text-sm font-medium text-red-900">{cancelConfirm}</p>}
      {reasonNeeded && (
        <ReasonPicker value={reasonKey} onPick={(key) => { setReasonKey(key); setMissing(false) }} note={note} onNote={setNote}
          options={COACH_REASONS} labels={MOVE_REASON_LABELS} seenBy={`Everyone in the ${noun} sees this.`} missing={missing} />
      )}
      <div className="grid gap-2 sm:grid-cols-2">
        <Button variant="destructive" disabled={sending} onClick={cancel}>{coachCancelButton(dayText(startsAt, timeZone), sessionKind)}</Button>
        <Button variant="outline" disabled={sending} onClick={() => setAsking(false)}>Back</Button>
      </div>
    </div>
  )
}
