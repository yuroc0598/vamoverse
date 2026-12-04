import { cn } from '@/lib/utils'

export function RacketIcon({ className }: { className?: string }) {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className={cn('lucide lucide-racket', className)} aria-hidden>
      <path d="m6 3 13 13m-9-9 6-4 5 5-4 6M3 21l6-5" />
    </svg>
  )
}
