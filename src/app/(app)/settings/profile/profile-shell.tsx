import Link from 'next/link'
import { ChevronLeft } from 'lucide-react'

export function ProfileShell({ title, backHref, backLabel, children }: { title: string; backHref: string; backLabel: string; children: React.ReactNode }) {
  return (
    <div data-ep-page className="min-h-[100dvh] bg-[#F5F6F6] pb-8 max-md:pb-[calc(2rem+var(--tab-bar-height,calc(62px+env(safe-area-inset-bottom))))] md:min-h-screen">
      <header className="flex h-[52px] items-center gap-2 px-2">
        <Link href={backHref} aria-label={backLabel} data-log="me.subBack" className="flex h-11 w-11 shrink-0 items-center justify-center text-[#1D2124]">
          <ChevronLeft className="h-6 w-6" aria-hidden />
        </Link>
        <h1 className="min-w-0 flex-1 truncate text-center text-[17px] font-semibold text-[#1D2124]">{title}</h1>
        <span className="w-11 shrink-0" aria-hidden />
      </header>
      <div className="mx-auto w-full max-w-[688px] space-y-5 px-4 pt-1">{children}</div>
    </div>
  )
}
