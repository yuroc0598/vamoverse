'use client'
import Link from 'next/link'
import { useEffect, useState } from 'react'
import { Ellipsis } from 'lucide-react'
import { toast } from 'sonner'
import { COACH_COPY as C } from '@/lib/format'

export function CoachMenu({ title, slug, isSelf }: { title: string; slug: string; isSelf: boolean }) {
  const [open, setOpen] = useState(false)
  useEffect(() => {
    if (!open) return
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') setOpen(false) }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [open])
  async function share() {
    const link = typeof window === 'undefined' ? `/p/${slug}` : window.location.href
    if (typeof navigator !== 'undefined' && navigator.share) {
      await navigator.share({ title, url: link }).catch(() => undefined)
    } else if (typeof navigator !== 'undefined' && navigator.clipboard) {
      await navigator.clipboard.writeText(link)
      toast.success(C.linkCopied)
    }
    setOpen(false)
  }
  return (
    <div className="relative">
      <button type="button" data-log="coachPage.menu" aria-label={C.more} aria-expanded={open} onClick={() => setOpen((v) => !v)}
        className="flex h-11 w-11 items-center justify-center rounded-full text-white">
        <Ellipsis className="h-6 w-6" aria-hidden />
      </button>
      {open && (
        <>
          <div className="fixed inset-0 z-40" aria-hidden onClick={() => setOpen(false)} />
          <div role="menu" className="absolute right-0 top-12 z-50 w-52 overflow-hidden rounded-xl bg-white py-1 shadow-lg">
            <button type="button" role="menuitem" data-log="coachPage.share" onClick={() => void share()}
              className="flex min-h-11 w-full items-center px-4 text-left text-[15px] text-[#1D2124]">
              {C.share}
            </button>
            {isSelf && (
              <Link href="/me/public-page" role="menuitem" data-log="coachPage.edit" onClick={() => setOpen(false)}
                className="flex min-h-11 w-full items-center px-4 text-[15px] text-[#1D2124]">
                {C.edit}
              </Link>
            )}
          </div>
        </>
      )}
    </div>
  )
}
