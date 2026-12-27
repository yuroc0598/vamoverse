'use client'
import { useEffect, useRef, useState } from 'react'
import Image from 'next/image'
import { Avatar } from '@/components/avatar'
import { PHOTO_COPY as C } from '@/lib/format'
import { photoSrc } from '@/lib/photo-src'

export function PhotoZoom({ name, photoUrl, size = 84, className, log }: { name: string; photoUrl?: string | null; size?: number; className?: string; log: string }) {
  const [open, setOpen] = useState(false)
  const opener = useRef<HTMLButtonElement | null>(null)
  const close = () => { setOpen(false); opener.current?.focus() }
  useEffect(() => {
    if (!open) return
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') close() }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [open ])
  const src = photoSrc(photoUrl)
  return (
    <>
      <button ref={opener} type="button" data-log={log} aria-label={C.open} aria-haspopup="dialog" onClick={() => setOpen(true)} className="shrink-0 rounded-full">
        <Avatar name={name} photoUrl={photoUrl} size={size} shape="round" className={className} />
      </button>
      {open && (
        <div role="dialog" aria-modal="true" aria-label={name} className="fixed inset-0 z-50 flex flex-col items-center justify-center gap-4 bg-black/85 p-6" onClick={() => close()}>
          {src ? (
            <Image src={src} alt="" width={320} height={320} unoptimized referrerPolicy="same-origin" className="h-auto w-full max-w-[320px] rounded-2xl object-cover" />
          ) : (
            <span aria-hidden className="flex h-[160px] w-[160px] items-center justify-center rounded-full bg-gray-100 text-3xl font-semibold text-muted-foreground">
              {name.trim().split(/\s+/).slice(0, 2).map((p) => p[0]?.toUpperCase() ?? '').join('')}
            </span>
          )}
          <button type="button" data-log={`${log}.close`} onClick={() => close()} className="flex h-11 items-center rounded-full bg-white px-6 text-[15px] font-semibold text-[#1D2124]">
            {C.close}
          </button>
        </div>
      )}
    </>
  )
}
