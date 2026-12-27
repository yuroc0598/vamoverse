'use client'
import Link from 'next/link'
import type { MouseEvent, ReactNode } from 'react'

export function TodayLink({ href, className, children }: { href: string; className?: string; children: ReactNode }) {
  const onClick = (event: MouseEvent<HTMLAnchorElement>) => {
    const cut = href.indexOf('#')
    if (cut < 0) return
    const url = href.slice(0, cut)
    if (url && url !== window.location.pathname + window.location.search) return
    const el = document.getElementById(href.slice(cut + 1))
    if (el) {
      event.preventDefault()
      el.scrollIntoView()
    }
  }
  return <Link href={href} className={className} onClick={onClick}>{children}</Link>
}
