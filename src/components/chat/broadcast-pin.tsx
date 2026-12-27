import Link from 'next/link'
import { GraduationCap } from 'lucide-react'
import { EP } from '@/components/emerald/styles'
import { cn } from '@/lib/utils'

export function BroadcastPin({ title, preview }: { title: string; preview: string }) {
  return (
    <Link href="/messages/students" data-log="chat.openAllStudents"
      className={cn(EP.row, 'flex min-h-[74px] items-center gap-3 px-1 py-2 focus-visible:outline focus-visible:outline-2 focus-visible:outline-emerald-pearl-emerald-green')}>
      <span className="relative shrink-0">
        <span aria-hidden className="grid h-[48px] w-[48px] place-items-center rounded-full bg-[#C9DFD3] text-emerald-pearl-fir"><GraduationCap className="h-6 w-6" /></span>
      </span>
      <span className="min-w-0 flex-1">
        <b className={cn('block truncate text-[15px] font-semibold', EP.text.title)}>{title}</b>
        <span className="block truncate text-sm text-emerald-pearl-readable">{preview}</span>
      </span>
      <span className="shrink-0 text-[11px] text-emerald-pearl-readable">Pinned</span>
    </Link>
  )
}
