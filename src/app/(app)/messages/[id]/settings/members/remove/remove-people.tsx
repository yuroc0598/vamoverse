"use client"
import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { ChevronRight } from 'lucide-react'
import { toast } from 'sonner'
import { Avatar } from '@/components/avatar'
import { send } from '@/lib/client/actions'
import { ask } from '@/lib/client/ask'
import { removeThreadMember } from '@/api/sdk.gen'
import { CLASS_MEMBERS_COPY as C } from '@/lib/format'

type Member = { ref: string; name: string; photoUrl: string | null; kin: string | null }

export function RemovePeople({ threadId, className, members, chatBoundary }: { threadId: string; className: string; members: Member[]; chatBoundary: string | null }) {
  const router = useRouter()
  const [gone, setGone] = useState<string[]>([])
  const [busy, setBusy] = useState<string | null>(null)
  const left = members.filter((m) => !gone.includes(m.ref))

  async function remove(m: Member) {
    if (busy) return
    const first = m.name.split(' ')[0] ?? m.name
    if (!(await ask(C.removeBody.replace('{name}', first).replace('{class}', className), C.removeConfirm, C.removeTitle.replace('{name}', first), 'danger'))) return
    setBusy(m.ref)
    try {
      await send(removeThreadMember, { path: { threadId, memberRef: m.ref }, headers: { 'X-Page-Session': chatBoundary } })
      toast.success(C.removed)
      setGone((g) => [...g, m.ref])
      router.refresh()
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Something went wrong.')
    } finally {
      setBusy(null)
    }
  }

  if (!left.length) return <p className="px-1 py-3 text-sm text-emerald-pearl-readable">{C.noMembers}</p>
  return (
    <ul className="divide-y overflow-hidden rounded-2xl border bg-white">
      {left.map((m) => (
        <li key={m.ref}>
          <button type="button" disabled={busy !== null} onClick={() => void remove(m)} data-log="members.remove.pick"
            className="flex min-h-14 w-full items-center gap-3 px-4 py-2 text-left disabled:opacity-60">
            <Avatar name={m.name} photoUrl={m.photoUrl} size={40} shape="round" />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-medium">{m.name}</span>
              {m.kin && <span className="block truncate text-xs text-emerald-pearl-readable">{m.kin}</span>}
            </span>
            <ChevronRight className="h-5 w-5 shrink-0 text-emerald-pearl-readable" aria-hidden />
          </button>
        </li>
      ))}
    </ul>
  )
}
