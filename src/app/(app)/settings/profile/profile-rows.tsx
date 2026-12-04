"use client"
import { useCallback, useState } from 'react'
import Link from 'next/link'
import { ChevronRight, UserPlus } from 'lucide-react'
import { Avatar } from '@/components/avatar'
import { HUB_ICON, HUB_ROW, HubBlock, HubItem } from '@/components/hub-rows'
import { PhotoButton } from '@/components/photo-sheet'
import { PROFILE_COPY as C } from '@/lib/format'
import { NameEditSheet } from '../../me/name-edit-sheet'

const ROW = `${HUB_ROW} items-center py-2.5 font-normal`
const chevron = <ChevronRight className="h-4 w-4 shrink-0 text-[#a8a9ae]" aria-hidden />

function Line({ title, value }: { title: string; value: string }) {
  return (
    <span className="min-w-0 flex-1">
      <span className="block text-[15px] font-semibold leading-[1.3]">{title}</span>
      <span className="block truncate text-[13px] text-[#66676c]">{value}</span>
    </span>
  )
}

export function ProfileRows({ name, username, photoUrl, phone, email, rating, addChildHref }: { name: string; username: string | null; photoUrl: string | null; phone: string | null; email: string | null; rating: string | null; addChildHref: string | null }) {
  const [open, setOpen] = useState(false)
  const close = useCallback(() => setOpen(false), [])
  return (
    <>
      <HubBlock label={C.title}>
        <HubItem>
          <button type="button" className={ROW} onClick={() => setOpen(true)} data-log="profile.name">
            <Avatar name={name} photoUrl={photoUrl} size={28} shape="square" />
            <Line title={C.name} value={name} />{chevron}
          </button>
        </HubItem>
        <HubItem>
          <button type="button" className={ROW} onClick={() => setOpen(true)} data-log="profile.username">
            <Line title={C.username} value={username ? `@${username}` : C.none} />{chevron}
          </button>
        </HubItem>
        {phone && <HubItem><div className={ROW}><Line title={C.phone} value={phone} /></div></HubItem>}
        <HubItem>
          <Link href="/settings/account#account" className={ROW} data-log="profile.email">
            <Line title={C.email} value={email ?? C.none} />{chevron}
          </Link>
        </HubItem>
        <HubItem>
          <div className={ROW}>
            <span className="min-w-0 flex-1 text-[15px] font-semibold">{C.photo}</span>
            <PhotoButton name={name} photoUrl={photoUrl} size={36} shape="square" />
          </div>
        </HubItem>
        <HubItem>
          <Link href="/settings/account#profile" className={ROW} data-log="profile.rating">
            <span className="min-w-0 flex-1 text-[15px] font-semibold">{rating ?? C.addRating}</span>{chevron}
          </Link>
        </HubItem>
      </HubBlock>
      {addChildHref && (
        <HubBlock>
          <HubItem>
            <Link href={addChildHref} className={HUB_ROW} data-log="profile.addChild">
              <UserPlus className={HUB_ICON} aria-hidden />
              <span className="min-w-0 flex-1">{C.addChild}</span>{chevron}
            </Link>
          </HubItem>
        </HubBlock>
      )}
      <NameEditSheet name={name} username={username} open={open} onClose={close} />
    </>
  )
}
