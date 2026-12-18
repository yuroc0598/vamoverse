'use client'
import Link from 'next/link'
import { QrCode } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { SHARE_PAGE_COPY as C } from '@/lib/client/share-link'
import { ME_QR_TRIGGER } from './qr-trigger'

// Build 83 E-web (mirror E-iOS share menu): the QR icon opens the standalone
// share page (QR + link + copy + text invite). No inline QR, no native share.
export function ProviderShare() {
  return (
    <Button type="button" variant="ghost" size="icon" className={ME_QR_TRIGGER} aria-label={C.title} data-log="me.shareMyPage" asChild>
      <Link href="/me/share"><QrCode size={20} aria-hidden /></Link>
    </Button>
  )
}
