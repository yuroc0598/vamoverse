'use client'
import { useRouter } from 'next/navigation'
import type { MouseEvent, ReactNode } from 'react'

export function EntryTapHandler({ children }: { children: ReactNode }) {
  const router = useRouter()
  const onClick = (event: MouseEvent) => {
    const anchor = (event.target as HTMLElement).closest?.('a[data-entry]')
    if (!anchor || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return
    if (!window.matchMedia('(min-width: 891px)').matches) return
    const id = anchor.getAttribute('data-entry')
    if (!id) return
    event.preventDefault()
    const url = new URL(window.location.href)
    url.searchParams.set('entry', id)
    router.push(`${url.pathname}${url.search}`, { scroll: false })
  }
  return <div onClickCapture={onClick}>{children}</div>
}
