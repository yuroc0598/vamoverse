'use client'
import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { ChevronRight } from 'lucide-react'
import { Avatar } from '@/components/avatar'
import { Sheet } from '@/components/sheet'
import { PROGRESS_COPY as C } from '@/lib/format'

export function ProgressPicker({ kids }: { kids: { id: string; displayName: string; photoUrl: string | null }[] }) {
  const router = useRouter()
  const [open, setOpen] = useState(true)
  if (kids.length === 0) return null
  return (
    <Sheet title={C.title} open={open} onClose={() => setOpen(false)}>
      <ul className="divide-y overflow-hidden rounded-2xl border">
        {kids.map((kid) => (
          <li key={kid.id}>
            <button type="button" data-log="progress.pick" onClick={() => { setOpen(false); router.replace(`/progress?k=${kid.id}`) }}
              className="flex min-h-[56px] w-full items-center gap-3 px-4 text-left">
              <Avatar name={kid.displayName} photoUrl={kid.photoUrl} size={40} shape="round" />
              <span className="min-w-0 flex-1 truncate text-[17px]">{kid.displayName}</span>
              <ChevronRight className="h-5 w-5 shrink-0 text-[#B9BFC2]" aria-hidden />
            </button>
          </li>
        ))}
      </ul>
    </Sheet>
  )
}
