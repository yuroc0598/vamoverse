import Image from 'next/image'
import { User } from 'lucide-react'
import { Avatar } from '@/components/avatar'
import { photoSrc } from '@/lib/photo-src'
import { cn } from '@/lib/utils'
import type { Thread } from '@/api/types.gen'

const SIZE = 48

function Tile({ photoUrl, single }: { photoUrl: string | null; single: boolean }) {
  const src = photoSrc(photoUrl)
  const shape = single ? 'rounded-[5px]' : 'rounded-[2px]'
  if (src) return <Image src={src} alt="" width={SIZE} height={SIZE} unoptimized referrerPolicy="same-origin" className={cn('h-full w-full min-w-0 object-cover', shape)} />
  return <span aria-hidden data-tile="anonymous" className={cn('grid h-full w-full min-w-0 place-items-center bg-[#C9DFD3]', shape)}><User className={single ? 'h-6 w-6' : 'h-4 w-4'} strokeWidth={2} /></span>
}

export function ThreadThumb({ thread }: { thread: Pick<Thread, 'title' | 'kind' | 'photoUrl' | 'photoTiles'> }) {
  const group = thread.kind !== 'direct' && thread.kind !== 'pair'
  if (!group || thread.photoTiles.length === 0) return <Avatar name={thread.title} photoUrl={group ? null : thread.photoUrl} size={SIZE} shape="round" />
  const count = thread.photoTiles.length
  const single = count === 1
  const pair = count === 2
  const trio = count === 3
  return (
    <span aria-hidden data-thumb="group" className={cn('grid shrink-0 gap-px overflow-hidden rounded-full bg-[#e4e6e7] p-0.5', single ? 'grid-cols-1 grid-rows-1' : pair ? 'grid-cols-2 grid-rows-1' : trio ? 'grid-cols-4 grid-rows-2' : 'grid-cols-2 grid-rows-2')} style={{ width: SIZE, height: SIZE }}>
      {thread.photoTiles.map((t, i) => <span key={i} className={cn('min-h-0 min-w-0', trio && (i === 0 ? 'col-span-2 col-start-2' : 'col-span-2'))}><Tile photoUrl={t.photoUrl} single={single} /></span>)}
    </span>
  )
}
