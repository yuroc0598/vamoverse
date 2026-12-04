"use client"
import { useCallback, useState } from 'react'
import Link from 'next/link'
import { Avatar } from '@/components/avatar'
import { ME_EDIT_COPY as C } from '@/lib/format'
import { NameEditSheet } from './name-edit-sheet'
import { AdultQrShare } from './adult-qr-share'
import { ProviderShare } from './provider-share'

export function MeProfile({ name, username, photoUrl, publicPath, qr, providerShare }: { name: string; username: string | null; photoUrl: string | null; publicPath?: string | null; qr?: { boundary: string; origin: string } | null; providerShare?: { url: string; text: string; qr: string | null } | null }) {
  const [open, setOpen] = useState(false)
  const close = useCallback(() => setOpen(false), [])
  const label = (
    <>
      <span className="block text-[clamp(1.28rem,3.1vw,1.7rem)] font-[740] leading-[1.15] tracking-[-0.035em] [overflow-wrap:anywhere]">{name}</span>
      {username && <span className="block text-sm text-muted-foreground">@{username}</span>}
    </>
  )
  return (
    <div className="flex min-h-[92px] items-center gap-3.5 border-y bg-white px-4 py-3.5">
      <Avatar name={name} photoUrl={photoUrl} size={72} shape="square" className="border border-[#ededee]" />
      <div className="min-w-0 flex-1">
        {publicPath ? (
          <Link href={publicPath} aria-label={C.publicLabel} className="block max-w-full text-left" data-log="me.publicPage">{label}</Link>
        ) : (
          <button type="button" onClick={() => setOpen(true)} aria-label={C.editLabel} className="block max-w-full text-left" data-log="me.editName">{label}</button>
        )}
      </div>
      {providerShare ? <ProviderShare url={providerShare.url} text={providerShare.text} qr={providerShare.qr} /> : qr && <AdultQrShare key={qr.boundary} boundary={qr.boundary} origin={qr.origin} />}
      <NameEditSheet name={name} username={username} open={open} onClose={close} />
    </div>
  )
}
