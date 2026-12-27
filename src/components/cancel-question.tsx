"use client"
import { useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import { cancelReasonError, type CancelReasonValue } from '@/lib/cancel-reasons'
import type { CancelQuestionModel } from '@/lib/cancel-question'
import { ReasonPicker } from '@/components/reason-picker'

export function QuestionDialog({ label, onClose, children }: { label: string; onClose: () => void; children: React.ReactNode }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])
  return (
    <div role="dialog" aria-modal="true" aria-label={label} className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
      onClick={(e) => { if (e.target === e.currentTarget) onClose() }}>
      <div className="max-h-[85vh] w-full max-w-lg overflow-auto rounded-2xl bg-white p-4">{children}</div>
    </div>
  )
}

export function CancelQuestion({ model, notice, busy, onConfirm, onKeep }: {
  model: CancelQuestionModel
  notice?: string | null
  busy: boolean
  onConfirm: (selection: { key: CancelReasonValue; note: string } | null) => void
  onKeep: () => void
}) {
  const [reason, setReason] = useState<CancelReasonValue | ''>('')
  const [note, setNote] = useState('')
  const [error, setError] = useState<string | null>(null)
  const confirm = () => {
    if (model.empty) {
      onConfirm(null)
      return
    }
    const problem = cancelReasonError(reason, note)
    if (problem) {
      setError(problem)
      return
    }
    setError(null)
    onConfirm({ key: reason as CancelReasonValue, note: note.trim() })
  }
  return (
    <div className="space-y-3 rounded-xl bg-gray-50 p-4">
      <p className="font-semibold">{model.title}</p>
      <div className="space-y-1 text-sm">
        {model.what ? <p>{model.what}</p> : null}
        <p>{model.told}</p>
        {model.extra.map((line, i) => <p key={i}>{line}</p>)}
        {model.cardLine ? <p>{model.cardLine}</p> : null}
        {model.coachLine ? <p>{model.coachLine}</p> : null}
      </div>
      {model.families.length > 0 && (
        <details open={model.familiesOpen} className="rounded-xl border bg-white px-4 py-3">
          <summary className="cursor-pointer text-sm font-medium">{model.familiesTitle}</summary>
          <ul className="mt-2 max-h-56 space-y-3 overflow-auto">
            {model.families.map((f, i) => (
              <li key={`${i}-${f.name}`} className="text-sm">
                <p className="font-medium">{f.name}</p>
                {f.lines.map((line, j) => <p key={j} className="text-muted-foreground">{line}</p>)}
              </li>
            ))}
          </ul>
        </details>
      )}
      {model.onlySession && <p className="text-sm">Only this session is cancelled. Everything else stays as scheduled.</p>}
      {!model.empty && (
        <ReasonPicker value={reason} note={note} error={error} sees={model.reasonSees}
          onValue={(v) => { setReason(v); setError(null) }} onNote={setNote} />
      )}
      {notice && <p className="rounded-xl bg-amber-50 p-3 text-sm">{notice}</p>}
      <div className="grid gap-2 sm:grid-cols-2">
        <Button variant="destructive" disabled={busy} onClick={confirm}>{model.redLabel}</Button>
        <Button variant="outline" disabled={busy} onClick={onKeep}>{model.keepLabel}</Button>
      </div>
    </div>
  )
}
