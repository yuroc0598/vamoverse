import { cn } from '@/lib/utils'

export const PAGE_TITLE = 'text-[clamp(1.5rem,3.4vw,2.15rem)] font-[760] leading-[1.12] tracking-[-0.045em]'

export function PageTitle({ className, children }: { className?: string; children: React.ReactNode }) {
  return <h1 className={cn(PAGE_TITLE, className)}>{children}</h1>
}
