"use client"
import Link from 'next/link'
import { Avatar } from '@/components/avatar'
import { EP } from '@/components/emerald/styles'
import { ME_EDIT_COPY as C } from '@/lib/format'
import { MY_PAGE_PATH } from '@/lib/my-page'
import { cn } from '@/lib/utils'
import { AdultQrShare } from './adult-qr-share'
import { ProviderShare } from './provider-share'

export function MeProfile({ name, username, photoUrl, publicPath, qr, providerShare }: { name: string; username: string | null; photoUrl: string | null; publicPath?: string | null; qr?: { boundary: string; origin: string } | null; providerShare?: { url: string; text: string; qr: string | null } | null }) {
  const label = (
    <>
      <span className={cn('block text-[clamp(1.28rem,3.1vw,1.7rem)] font-[740] leading-[1.15] tracking-[-0.035em] [overflow-wrap:anywhere]', EP.text.title)}>{name}</span>
      {username && <span className={cn('mt-1 block text-sm', EP.text.secondary)}>@{username}</span>}
    </>
  )
  return (
    <div className="flex min-h-[94px] items-center gap-2 py-[14px]">
      <div className="flex min-w-0 flex-1 items-center gap-3.5">
        <Avatar name={name} photoUrl={photoUrl} size={72} shape="square" className="border border-emerald-pearl-jade-mint/30 max-[700px]:!size-[54px]" />
        <div className="min-w-0 flex-1">
          {publicPath ? (
            <Link href={publicPath} aria-label={C.publicLabel} className="block max-w-full text-left" data-log="me.publicPage">{label}</Link>
          ) : (
            <Link href={MY_PAGE_PATH} aria-label={C.myPageLabel} className="block max-w-full text-left" data-log="me.myPage">{label}</Link>
          )}
        </div>
      </div>
      {providerShare ? <ProviderShare url={providerShare.url} text={providerShare.text} qr={providerShare.qr} /> : qr && <AdultQrShare key={qr.boundary} boundary={qr.boundary} origin={qr.origin} />}
    </div>
  )
}
