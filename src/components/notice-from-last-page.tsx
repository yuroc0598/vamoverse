'use client'

import { useEffect } from 'react'
import { toast } from 'sonner'
import { takeNoticeFromLastPage } from '@/lib/client/next-notice'

export function NoticeFromLastPage() {
  useEffect(() => {
    const kept = takeNoticeFromLastPage()
    if (kept) toast[kept.kind](kept.text)
  }, [])
  return null
}
