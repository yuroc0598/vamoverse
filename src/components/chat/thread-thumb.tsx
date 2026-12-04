import Image from 'next/image'
import { Avatar } from '@/components/avatar'
import { photoSrc } from '@/lib/photo-src'
import { cn } from '@/lib/utils'
import type { CommandOutput } from '@/server/commands/registry'

type Thread = CommandOutput<'messages.threads'>[number]

const SIZE = 48

function Tile({ photoUrl, single }: { photoUrl: string | null; single: boolean }) {
  const src = photoSrc(photoUrl)
  const shape = single ? 'rounded-[5px]' : 'rounded-[2px]'
  if (src) return <Image src={src} alt="" width={SIZE} height={SIZE} unoptimized referrerPolicy="same-origin" className={cn('h-full w-full min-w-0 object-cover', shape)} />
  return <span aria-hidden data-tile="anonymous" className={cn('block h-full w-full min-w-0 bg-[#d3d5d8]', shape)} />
}

export function ThreadThumb({ thread }: { thread: Pick<Thread, 'title' | 'kind' | 'photoUrl' | 'photoTiles'> }) {
  const group = thread.kind !== 'direct' && thread.kind !== 'pair'
  if (!group || thread.photoTiles.length === 0) return <Avatar name={thread.title} photoUrl={group ? null : thread.photoUrl} size={SIZE} shape="square" />
  const single = thread.photoTiles.length === 1
  return (
    <span aria-hidden data-thumb="group" className={cn('grid shrink-0 gap-px overflow-hidden rounded-[7px] bg-[#e4e6e7] p-0.5', single ? 'grid-cols-1 grid-rows-1' : 'grid-cols-2 grid-rows-2')} style={{ width: SIZE, height: SIZE }}>
      {thread.photoTiles.map((t, i) => <Tile key={i} photoUrl={t.photoUrl} single={single} />)}
    </span>
  )
}
