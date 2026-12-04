import Link from 'next/link'
import { Avatar } from '@/components/avatar'
import { GROUP_DETAILS_COPY as G } from '@/lib/format'
import { formatDateTime } from '@/lib/time'

export interface AnnouncementRowData {
  id: string
  text: string
  sentAt: Date | string
  pinned: boolean
  author: { label: string; photoUrl: string | null }
  jump: { messageId: string } | null
}

export function AnnouncementRow({ threadId, item, zone }: { threadId: string; item: AnnouncementRowData; zone: string }) {
  const body = (
    <>
      <Avatar name={item.author.label} photoUrl={item.author.photoUrl} size={40} />
      <span className="min-w-0 flex-1">
        <span className="block break-words text-sm font-medium">{item.text}</span>
        <span className="block text-xs text-muted-foreground">{formatDateTime(item.sentAt, zone)}{item.pinned ? ` · ${G.pinned}` : ''}</span>
      </span>
    </>
  )
  return (
    <li>
      {item.jump
        ? <Link href={`/messages/${threadId}?around=${encodeURIComponent(item.jump.messageId)}`} data-log="chatInfo.announcementJump" className="flex min-h-12 items-center gap-3 px-4 py-2 hover:bg-gray-50">{body}</Link>
        : <div className="flex min-h-12 items-center gap-3 px-4 py-2">{body}</div>}
    </li>
  )
}
