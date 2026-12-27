'use client'
import { useEffect } from 'react'
import { EpButton } from '@/components/emerald/controls'
import { EP } from '@/components/emerald/styles'

export interface KidDialogButton { label: string; kind: 'primary' | 'danger' | 'plain'; onClick: () => void }

export function KidDialog({ title, body, buttons, onClose }: { title: string; body: string; buttons: KidDialogButton[]; onClose: () => void }) {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])
  return (
    <div role="dialog" aria-modal="true" aria-label={title} className={EP.confirm.scrim}
      onClick={(event) => { if (event.target === event.currentTarget) onClose() }}
      onKeyDown={(event) => { if (event.key === 'Escape') onClose() }}>
      <div className={EP.confirm.surface}>
        <div className={EP.confirm.top}>
          <h2 className={EP.confirm.title}>{title}</h2>
        </div>
        <p className={EP.confirm.body}>{body}</p>
        <div className={EP.confirm.actions}>
          {buttons.map((button) =>
            button.kind === 'primary' ? (
              <EpButton key={button.label} surface="sheet" variant="primary" size="question" onClick={button.onClick}>{button.label}</EpButton>
            ) : button.kind === 'danger' ? (
              <EpButton key={button.label} surface="sheet" variant="choiceRed" size="question" onClick={button.onClick}>{button.label}</EpButton>
            ) : (
              <EpButton key={button.label} surface="sheet" variant="choice" size="question" onClick={button.onClick}>{button.label}</EpButton>
            ),
          )}
        </div>
      </div>
    </div>
  )
}
