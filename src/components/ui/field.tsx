"use client"
import * as React from 'react'
import { cn } from '@/lib/utils'
import { Input } from './input'

const controlClass = 'flex w-full rounded-xl border border-input bg-background px-4 py-2 text-base sm:text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-clay-500 disabled:opacity-50'

interface FieldProps {
  label: string
  hint?: string
  className?: string
  tap44?: boolean
  children: (id: string, describedBy?: string) => React.ReactNode
}

function Field({ label, hint, className, tap44 = false, children }: FieldProps) {
  const id = React.useId()
  const hintId = hint ? `${id}-hint` : undefined
  return (
    <div className={cn('min-w-0 space-y-1.5', className)}>
      <label htmlFor={id} className={tap44 ? "relative text-sm font-medium after:absolute after:inset-x-0 after:top-1/2 after:h-11 after:-translate-y-1/2 after:content-['']" : 'text-sm font-medium'}>{label}</label>
      {children(id, hintId)}
      {hint && <p id={hintId} className="text-xs text-muted-foreground">{hint}</p>}
    </div>
  )
}

type InputProps = Omit<React.InputHTMLAttributes<HTMLInputElement>, 'id'> & { label: string; hint?: string }

export function TextField({ label, hint, className, tap44 = false, ...props }: InputProps & { tap44?: boolean }) {
  return <Field label={label} hint={hint} className={className} tap44={tap44}>{(id, d) => <Input id={id} aria-describedby={d} {...props} />}</Field>
}

export function TextAreaField({ label, hint, className, ...props }: Omit<React.TextareaHTMLAttributes<HTMLTextAreaElement>, 'id'> & { label: string; hint?: string }) {
  return (
    <Field label={label} hint={hint} className={className}>
      {(id, d) => <textarea id={id} aria-describedby={d} className={cn(controlClass, 'min-h-24')} {...props} />}
    </Field>
  )
}

export function SelectField({ label, hint, className, options, tap44 = false, ...props }: Omit<React.SelectHTMLAttributes<HTMLSelectElement>, 'id'> & {
  label: string; hint?: string; tap44?: boolean; options: { value: string; label: string; disabled?: boolean }[]
}) {
  return (
    <Field label={label} hint={hint} className={className} tap44={tap44}>
      {(id, d) => (
        <select id={id} aria-describedby={d} className={cn(controlClass, 'h-11')} {...props}>
          {options.map((o) => <option key={o.value} value={o.value} disabled={o.disabled}>{o.label}</option>)}
        </select>
      )}
    </Field>
  )
}

export const PRICE_MIN_COPY = 'Enter a price of $0 or more.'

export function priceErrorOfCents(cents: number | null, isFree: boolean): string | null {
  if (isFree) return null
  return cents == null || cents < 0 ? PRICE_MIN_COPY : null
}

export function priceErrorOfDollars(raw: string, isFree: boolean): string | null {
  if (raw.trim() === '') return isFree ? null : PRICE_MIN_COPY
  const n = Number(raw)
  return Number.isFinite(n) && n >= 0 ? null : PRICE_MIN_COPY
}

export function moneyCleanText(raw: string): string {
  return raw.replace(/[$,\s]/g, '')
}

export function moneyTextToCents(value: string): number | null {
  const n = Number(value)
  return value === '' || !Number.isFinite(n) || n < 0 ? null : Math.round(n * 100)
}

export function MoneyField({ label, hint, className, cents, onCents, prefix = true, ...props }: Omit<InputProps, 'value' | 'onChange' | 'type' | 'prefix'> & {
  cents: number | null; onCents: (cents: number | null) => void; prefix?: boolean
}) {
  const [text, setText] = React.useState(cents == null ? '' : (cents / 100).toString())
  React.useEffect(() => {
    setText((current) => {
      if (current === '') return cents == null ? '' : (cents / 100).toString()
      const n = Number(current)
      if (Number.isFinite(n) && n >= 0 && Math.round(n * 100) === cents) return current
      if (cents == null && (!Number.isFinite(n) || n < 0)) return current
      return cents == null ? '' : (cents / 100).toString()
    })
  }, [cents])
  return (
    <Field label={label} hint={hint} className={className}>
      {(id, d) => (
        <div className="relative">
          {prefix && <span className="absolute left-4 top-1/2 -translate-y-1/2 text-sm text-muted-foreground">$</span>}
          <Input id={id} aria-describedby={d} inputMode="decimal" className={prefix ? 'pl-8' : undefined} value={text} {...props}
            onChange={(e) => {
              const value = moneyCleanText(e.target.value)
              setText(value)
              onCents(moneyTextToCents(value))
            }} />
        </div>
      )}
    </Field>
  )
}

export function CheckboxField({ label, hint, className, tap44 = false, ...props }: Omit<React.InputHTMLAttributes<HTMLInputElement>, 'type' | 'id'> & { label: React.ReactNode; hint?: string; tap44?: boolean }) {
  const id = React.useId()
  if (tap44) {
    return (
      <label htmlFor={id} className={cn("relative flex items-start gap-3 text-sm after:absolute after:inset-x-0 after:top-1/2 after:h-11 after:-translate-y-1/2 after:content-['']", className)}>
        <input id={id} type="checkbox" className="mt-1 h-4 w-4 shrink-0 accent-clay-500" {...props} />
        <span>
          {label}
          {hint && <span className="block text-xs text-muted-foreground">{hint}</span>}
        </span>
      </label>
    )
  }
  return (
    <div className={cn('flex items-start gap-3', className)}>
      <input id={id} type="checkbox" className="mt-1 h-4 w-4 accent-clay-500" {...props} />
      <label htmlFor={id} className="text-sm">
        {label}
        {hint && <span className="block text-xs text-muted-foreground">{hint}</span>}
      </label>
    </div>
  )
}

export function ChoiceGroup<T extends string>({ label, value, onChange, options }: {
  label: string; value: T; onChange: (value: T) => void; options: { value: T; label: string; hint?: string }[]
}) {
  return (
    <fieldset className="space-y-2">
      <legend className="text-sm font-medium">{label}</legend>
      <div className="grid gap-2 sm:grid-cols-2">
        {options.map((o) => (
          <button key={o.value} type="button" aria-pressed={value === o.value} onClick={() => onChange(o.value)}
            className={cn('rounded-xl border p-3 text-left text-sm transition-colors',
              value === o.value ? 'border-clay-500 bg-clay-50 ring-1 ring-clay-500' : 'bg-white hover:bg-gray-50')}>
            <span className="font-medium">{o.label}</span>
            {o.hint && <span className="block text-xs text-muted-foreground">{o.hint}</span>}
          </button>
        ))}
      </div>
    </fieldset>
  )
}
