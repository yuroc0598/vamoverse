"use client"
import { useEffect, useState } from 'react'
import { EP, epButton } from '@/components/emerald/styles'
import { SENT_REPORT_COPY } from '@/lib/sent-confirm'

export function SentReportSheet({ title, body, methods, pending, fault, onReport, onBack, confirmLabel, pendingLabel }: {
  title: string; body: string; methods: { value: string; label: string }[] | null; pending: boolean; fault: string | null;
  onReport: (method: string | null) => void; onBack: () => void; confirmLabel?: string; pendingLabel?: string
}) {
  const [method, setMethod] = useState<string | null>(methods?.length === 1 ? methods[0].value : null)
  const ready = methods === null || method !== null
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape' && !pending) onBack() }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [pending, onBack])
  return (
    <div role="dialog" aria-modal="true" aria-label={title} className={EP.confirm.scrim}
      onClick={(event) => { if (event.target === event.currentTarget && !pending) onBack() }}>
      <div className={EP.confirm.surface}>
        <div className={EP.confirm.top}>
          <h2 className={EP.confirm.title}>{title}</h2>
        </div>
        <p className={EP.confirm.body}>{body}</p>
        {methods && methods.length > 1 && (
          <div className="flex flex-wrap gap-2 px-5 pt-3" role="group" aria-label={title}>
            {methods.map((m) => (
              <button key={m.value} type="button" disabled={pending} onClick={() => setMethod(m.value)}
                className={epButton({ surface: 'sheet', variant: method === m.value ? 'primary' : 'choice', size: 'default' })}>{m.label}</button>
            ))}
          </div>
        )}
        {fault && <p role="alert" className="px-5 pt-3 text-[13px] font-medium text-emerald-pearl-alert-red">{fault}</p>}
        <div className={EP.confirm.actions}>
          <button type="button" disabled={pending || !ready} onClick={() => onReport(methods?.length === 1 ? methods[0].value : method)}
            className={epButton({ surface: 'sheet', variant: 'primary', size: 'question' })}>
            {pending ? (pendingLabel ?? 'Reporting…') : (confirmLabel ?? SENT_REPORT_COPY.report)}
          </button>
          <button type="button" disabled={pending} onClick={onBack}
            className={epButton({ surface: 'sheet', variant: 'choice', size: 'question' })}>{SENT_REPORT_COPY.back}</button>
        </div>
      </div>
    </div>
  )
}
