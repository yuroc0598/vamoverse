import Link from 'next/link'
import { ChevronLeft } from 'lucide-react'



export function SubHeader({ href, back, title }: { href: string; back: string; title: string }) {
  return (
    <div className="flex items-center gap-2">
      <Link href={href} aria-label={back} data-log="me.subBack" className="flex h-11 w-9 shrink-0 items-center justify-center text-clay-600 hover:text-clay-700">
        <ChevronLeft className="h-6 w-6" aria-hidden />
      </Link>
      <h1 className="px-1 text-[clamp(1.5rem,3.4vw,2.15rem)] font-[760] leading-[1.12] tracking-[-0.045em]">{title}</h1>
    </div>
  )
}

