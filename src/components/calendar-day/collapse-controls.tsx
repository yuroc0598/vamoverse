'use client'

import { useEffect, useState, type ReactNode } from 'react'
import { cn } from '@/lib/utils'

// Below md, the secondary calendar controls (view tabs + filter chips)
// collapse once the timeline scrolls, giving the timeline the space back.
// The date nav — date selection and Today — lives outside this wrapper and
// always stays reachable.
export function CollapseSecondary({ children }: { children: ReactNode }) {
  const [scrolled, setScrolled] = useState(false)
  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 96)
    onScroll()
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => window.removeEventListener('scroll', onScroll)
  }, [])
  return <div className={cn(scrolled && 'max-md:hidden')}>{children}</div>
}
