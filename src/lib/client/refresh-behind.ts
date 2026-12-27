"use client"
import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'

export function refreshBehind(refresh: () => void) {
  let here = true
  let changed = false
  return {
    open: () => { here = true },
    saved: () => {
      if (here) changed = true
      else refresh()
    },
    close: () => {
      here = false
      if (changed) refresh()
      changed = false
    },
  }
}

export function useRefreshBehind(): () => void {
  const router = useRouter()
  const [page] = useState(() => refreshBehind(() => router.refresh()))
  useEffect(() => {
    page.open()
    return page.close
  }, [page])
  return page.saved
}
