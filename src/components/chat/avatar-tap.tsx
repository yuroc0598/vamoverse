"use client"
import { useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { Avatar } from '@/components/avatar'
import { Sheet } from '@/components/sheet'
import type { TapAction } from '@/lib/photo-tap'
import { cn } from '@/lib/utils'

const slot = 'flex h-11 w-11 shrink-0 items-center justify-center rounded-full'
const ring = 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-clay-500'

export function AvatarTap({ action, name, photoUrl, size = 28 }: { action: TapAction; name: string; photoUrl: string | null; size?: number }) {
  const [bound, setBound] = useState<string | null>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const alias = action.kind === 'alias' ? action.name : null
  const showing = bound !== null && bound === alias

  useEffect(() => { if (bound !== null && bound !== alias) setBound(null) }, [bound, alias])

  if (action.kind === 'link') {
    return <Link href={action.href} aria-label={`Open profile: ${name}`} className={cn(slot, ring)}><Avatar name={name} photoUrl={photoUrl} size={size} /></Link>
  }
  if (action.kind === 'alias') {
    const close = () => {
      setBound(null)
      trigger.current?.focus()
    }
    return (
      <>
        <button ref={trigger} type="button" aria-label={action.name} aria-haspopup="dialog" onClick={() => setBound(action.name)} className={cn(slot, ring)}>
          <Avatar name={action.name} photoUrl={null} size={size} />
        </button>
        <Sheet title={bound ?? action.name} open={showing} onClose={close}>
          <div className="flex justify-center py-2"><Avatar name={bound ?? action.name} photoUrl={null} size={64} /></div>
        </Sheet>
      </>
    )
  }
  return <span className={slot}><Avatar name={name} photoUrl={photoUrl} size={size} /></span>
}
