"use client"
import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { ApiError } from '@/lib/api'
import { send } from '@/lib/client/actions'
import { textInvites } from '@/api/sdk.gen'
import { INVITE_PAGE_COPY as C } from '@/lib/format'

const MAX = 10
const inputClass = 'flex h-11 w-full rounded-xl border border-input bg-background px-4 text-base focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-clay-500 sm:text-sm'

export function InviteByPhone() {
  const router = useRouter()
  const [rows, setRows] = useState([''])
  const [errors, setErrors] = useState<Record<number, string>>({})
  const [pending, setPending] = useState(false)
  const filled = rows.filter((r) => r.trim())
  const set = (i: number, phone: string) => {
    setErrors((e) => { const next = { ...e }; delete next[i]; return next })
    setRows(rows.map((r, j) => (j === i ? phone : r)))
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    if (!filled.length) return
    const sent = rows.map((phone, i) => ({ phone: phone.trim(), i })).filter((r) => r.phone)
    setPending(true)
    try {
      const result = await send(textInvites, { body: { people: sent.map((r) => ({ phone: r.phone })) } })
      toast.success(result.message)
      setRows([''])
      setErrors({})
      router.refresh()
    } catch (error) {
      const message = error instanceof Error ? error.message.replace(/^[\w.]+: /, '') : 'Something went wrong.'
      const field = error instanceof ApiError ? String(error.details?.field ?? '') : ''
      const at = field.match(/^people\.(\d+)\./)
      if (at) setErrors({ [sent[Number(at[1])]?.i ?? 0]: message })
      else toast.error(message)
    } finally {
      setPending(false)
    }
  }

  return (
    <form onSubmit={submit} className="space-y-3" noValidate>
      <h2 className="text-sm font-semibold">{C.byPhone}</h2>
      {rows.map((r, i) => (
        <div key={i} className="space-y-1">
          <label className="sr-only" htmlFor={`invite-phone-${i}`}>{C.phone}</label>
          <input id={`invite-phone-${i}`} value={r} placeholder={C.phone} type="tel" inputMode="tel" autoComplete="tel" aria-invalid={Boolean(errors[i])}
            onChange={(e) => set(i, e.target.value)} className={inputClass} />
          {errors[i] && <p role="alert" className="text-sm text-red-700">{errors[i]}</p>}
        </div>
      ))}
      <div className="flex flex-wrap gap-2">
        {rows.length < MAX && <Button type="button" variant="outline" size="sm" className="h-11" onClick={() => setRows([...rows, ''])}>{C.addAnother}</Button>}
        <Button size="sm" className="h-11" disabled={pending || !filled.length} data-log="invite.sendText">{pending ? C.sending : C.send}</Button>
      </div>
    </form>
  )
}
