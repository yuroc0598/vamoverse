"use client"
import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { call, CommandError } from '@/lib/client/api'
import { INVITE_PAGE_COPY as C } from '@/lib/format'

const MAX = 10
const inputClass = 'flex h-11 w-full rounded-xl border border-input bg-background px-4 text-base focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-clay-500 sm:text-sm'

export function InviteByPhone() {
  const router = useRouter()
  const [rows, setRows] = useState([{ name: '', phone: '' }])
  const [errors, setErrors] = useState<Record<number, string>>({})
  const [pending, setPending] = useState(false)
  const filled = rows.filter((r) => r.name.trim() && r.phone.trim())
  const set = (i: number, patch: Partial<{ name: string; phone: string }>) => {
    setErrors((e) => { const next = { ...e }; delete next[i]; return next })
    setRows(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)))
  }

  async function send(e: React.FormEvent) {
    e.preventDefault()
    if (!filled.length) return
    const sent = rows.map((r, i) => ({ ...r, i })).filter((r) => r.name.trim() && r.phone.trim())
    setPending(true)
    try {
      const result = await call('invites.text', { people: sent.map((r) => ({ name: r.name.trim(), phone: r.phone.trim() })) })
      toast.success(result.message)
      setRows([{ name: '', phone: '' }])
      setErrors({})
      router.refresh()
    } catch (error) {
      const message = error instanceof Error ? error.message.replace(/^[\w.]+: /, '') : 'Something went wrong.'
      const field = error instanceof CommandError ? String(error.details?.field ?? '') : ''
      const at = field.match(/^people\.(\d+)\./)
      if (at) setErrors({ [sent[Number(at[1])]?.i ?? 0]: message })
      else toast.error(message)
    } finally {
      setPending(false)
    }
  }

  return (
    <form onSubmit={send} className="space-y-3" noValidate>
      <h2 className="text-sm font-semibold">{C.byPhone}</h2>
      {rows.map((r, i) => (
        <div key={i} className="space-y-1">
          <div className="grid grid-cols-2 gap-2">
            <label className="sr-only" htmlFor={`invite-name-${i}`}>{C.name}</label>
            <input id={`invite-name-${i}`} value={r.name} placeholder={C.name} autoComplete="off" onChange={(e) => set(i, { name: e.target.value })} className={inputClass} />
            <label className="sr-only" htmlFor={`invite-phone-${i}`}>{C.phone}</label>
            <input id={`invite-phone-${i}`} value={r.phone} placeholder={C.phone} type="tel" inputMode="tel" autoComplete="off" aria-invalid={Boolean(errors[i])}
              onChange={(e) => set(i, { phone: e.target.value })} className={inputClass} />
          </div>
          {errors[i] && <p role="alert" className="text-sm text-red-700">{errors[i]}</p>}
        </div>
      ))}
      <div className="flex flex-wrap gap-2">
        {rows.length < MAX && <Button type="button" variant="outline" size="sm" onClick={() => setRows([...rows, { name: '', phone: '' }])}>{C.addAnother}</Button>}
        <Button size="sm" disabled={pending || !filled.length} data-log="invite.sendText">{pending ? C.sending : C.send}</Button>
      </div>
    </form>
  )
}
