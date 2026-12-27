"use client"
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { ChevronLeft } from 'lucide-react'
export const PREV_PATH_KEY = 'vv:prevPath'
export const EXPECT_BACK_KEY = 'vv:expectBack'

export function shouldHistoryBack(prevPath: string | null, referrer: string, href: string): boolean {
  const target = href.split('?')[0]
  if (prevPath !== null && prevPath.split('?')[0] === target) return true
  try {
    return new URL(referrer).pathname === target
  } catch {
    return false
  }
}

function readPrevPath(): string | null {
  try {
    return sessionStorage.getItem(PREV_PATH_KEY)
  } catch {
    return null
  }
}

export function shouldFromBack(marker: string | null | undefined, search: string): boolean {
  if (!marker) return false
  try {
    return new URLSearchParams(search).get('from') === marker
  } catch {
    return false
  }
}

export function HistoryBack({ href, label, className, children, fromMarker, ...rest }: Omit<React.ComponentProps<typeof Link>, 'href' | 'aria-label' | 'children'> & { href: string; label: string; children?: React.ReactNode; fromMarker?: string | null }) {
  const router = useRouter()
  return (
    <Link href={href} aria-label={label} className={className ?? 'flex h-11 w-11 items-center justify-center rounded-full text-white'} {...rest}
      onClick={(e) => {
        if (shouldHistoryBack(readPrevPath(), document.referrer, href) || shouldFromBack(fromMarker, window.location.search)) {
          e.preventDefault()
          try { sessionStorage.setItem(EXPECT_BACK_KEY, href.split('?')[0]) } catch {}
          router.back()
        }
      }}>
      {children ?? <ChevronLeft className="h-6 w-6" aria-hidden />}
    </Link>
  )
}
