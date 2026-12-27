"use client"
import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { Avatar } from '@/components/avatar'
import { epButton } from '@/components/emerald/styles'
import { send } from '@/lib/client/actions'
import { addThreadMembers } from '@/api/sdk.gen'
import { CLASS_MEMBERS_COPY as C } from '@/lib/format'
import { cn } from '@/lib/utils'

export function AddPeople({ threadId, people, settingsHref, chatBoundary }: { threadId: string; people: { userId: string; name: string; photoUrl: string | null }[]; settingsHref: string; chatBoundary: string | null }) {
  const router = useRouter()
  const [picked, setPicked] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  const toggle = (id: string) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]))

  async function submit() {
    if (busy) return
    if (!picked.length) {
      toast(C.pickSome)
      return
    }
    setBusy(true)
    try {
      await send(addThreadMembers, { path: { threadId }, body: { userIds: picked }, headers: { 'X-Page-Session': chatBoundary } })
      toast.success(C.added)
      router.push(settingsHref)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Something went wrong.')
      setBusy(false)
    }
  }

  if (!people.length) return <p className="px-1 py-3 text-sm text-emerald-pearl-readable">{C.noMore}</p>
  return (
    <div className="flex flex-col space-y-4">
      <ul className="divide-y overflow-hidden rounded-2xl border bg-white">
        {people.map((p) => {
          const on = picked.includes(p.userId)
          return (
            <li key={p.userId} className="px-4 py-2">
              <label className="flex min-h-11 cursor-pointer items-center gap-3">
                <Avatar name={p.name} photoUrl={p.photoUrl} size={40} shape="round" />
                <span className="min-w-0 flex-1 truncate text-sm font-medium">{p.name}</span>
                <input type="checkbox" checked={on} onChange={() => toggle(p.userId)} data-log="members.add.pick"
                  className="h-5 w-5 shrink-0 accent-emerald-pearl-emerald-green" />
              </label>
            </li>
          )
        })}
      </ul>
      <div className="sticky bottom-[var(--tab-bar-height,calc(62px+env(safe-area-inset-bottom)))] bg-emerald-pearl-pure-white py-2 md:bottom-0">
        <button type="button" disabled={busy} onClick={() => void submit()} data-log="members.add.send"
          className={cn(epButton({ surface: 'sheet', variant: 'primary' }), 'w-full disabled:opacity-40')}>{C.add}</button>
      </div>
    </div>
  )
}
