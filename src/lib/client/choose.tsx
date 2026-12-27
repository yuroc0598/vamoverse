"use client"
import { createRoot } from 'react-dom/client'
import { EP, epButton } from '@/components/emerald/styles'
import { cn } from '@/lib/utils'

export type ChoiceTone = 'go' | 'back' | 'danger'

const toneClass = (tone: ChoiceTone): string =>
  tone === 'go'
    ? epButton({ surface: 'sheet', variant: 'primary', size: 'question' })
    : tone === 'danger'
      ? epButton({ surface: 'sheet', variant: 'choiceRed', size: 'question' })
      : epButton({ surface: 'sheet', variant: 'choice', size: 'question' })

export function choose<K extends string>(text: string, choices: Partial<Record<K, string>>, order: K[], title?: string, opts?: { tones?: Partial<Record<K, ChoiceTone>>; alert?: boolean; note?: string }): Promise<K | null> {
  return new Promise((resolve) => {
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    const done = (value: K | null) => {
      document.removeEventListener('keydown', onKey)
      root.unmount()
      host.remove()
      resolve(value)
    }
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') done(null) }
    document.addEventListener('keydown', onKey)
    const toneOf = (k: K): ChoiceTone => opts?.tones?.[k] ?? (k === order[0] ? 'go' : 'back')
    const wordClass = (tone: ChoiceTone): string => tone === 'danger' ? EP.confirm.alertDanger : EP.confirm.alertGo
    root.render(
      <div role="dialog" aria-modal="true" aria-label={title ?? text} className={EP.confirm.scrim}
        onClick={(event) => { if (event.target === event.currentTarget) done(null) }}>
        {opts?.alert ? (
          <div className={EP.confirm.alertSurface}>
            {title && <h2 className={EP.confirm.alertTitle}>{title}</h2>}
            <p className={EP.confirm.alertBody}>{text}</p>
            <div className={EP.confirm.alertRow}>
              {order.filter((k) => choices[k]).map((k) => (
                <button key={k} type="button" onClick={() => done(k)} className={wordClass(toneOf(k))}>{choices[k]}</button>
              ))}
            </div>
          </div>
        ) : (
        <div className={EP.confirm.surface}>
          {title ? (
            <>
              <div className={EP.confirm.top}>
                <h2 className={EP.confirm.title}>{title}</h2>
              </div>
              <p className={EP.confirm.body}>{text}</p>
              {opts?.note && <p className={EP.confirm.body}>{opts.note}</p>}
            </>
          ) : (
            <p className={cn(EP.confirm.body, 'pt-5')}>{text}</p>
          )}
          <div className={EP.confirm.actions}>
            {order.filter((k) => choices[k]).map((k) => (
              <button key={k} type="button" onClick={() => done(k)} className={toneClass(toneOf(k))}>{choices[k]}</button>
            ))}
          </div>
        </div>
        )}
      </div>,
    )
  })
}
