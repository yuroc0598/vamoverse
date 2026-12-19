import { forwardRef } from 'react'
import Link from 'next/link'
import { ChevronLeft, Search } from 'lucide-react'
import { cn } from '@/lib/utils'
import { EP, epButton, epChip, type EpButtonProps, type EpChipProps } from './styles'

export const EpButton = forwardRef<HTMLButtonElement, React.ButtonHTMLAttributes<HTMLButtonElement> & EpButtonProps>(
  function EpButton({ className, surface, variant, size, type = 'button', ...props }, ref) {
    return <button ref={ref} type={type} className={cn(epButton({ surface, variant, size }), className)} {...props} />
  },
)

export const EpChip = forwardRef<HTMLButtonElement, React.ButtonHTMLAttributes<HTMLButtonElement> & EpChipProps>(
  function EpChip({ className, surface, selected, type = 'button', ...props }, ref) {
    return <button ref={ref} type={type} aria-pressed={selected ?? false} className={cn(epChip({ surface, selected }), className)} {...props} />
  },
)

export const EpSearch = forwardRef<HTMLInputElement, React.InputHTMLAttributes<HTMLInputElement>>(
  function EpSearch({ className, type = 'search', ...props }, ref) {
    return (
      <div className="relative block">
        <Search aria-hidden className="pointer-events-none absolute left-[13px] top-[13px] h-[18px] w-[18px] text-white" />
        <input ref={ref} type={type} className={cn(EP.searchGreen, className)} {...props} />
      </div>
    )
  },
)

export function EpBadge({ children, className }: { children: React.ReactNode; className?: string }) {
  return <span className={cn(EP.badge, className)}>{children}</span>
}

export function EpBack({ href, label, className, ...props }: Omit<React.ComponentProps<typeof Link>, 'href' | 'aria-label' | 'children'> & { href: string; label: string }) {
  return (
    <Link href={href} aria-label={label} className={cn(EP.back, className)} {...props}>
      <ChevronLeft aria-hidden className="h-5 w-5" />
    </Link>
  )
}

export function EpSectionHeading({ children, className, ...props }: React.HTMLAttributes<HTMLHeadingElement>) {
  return <h2 className={cn(EP.sectionHeading, className)} {...props}>{children}</h2>
}

export function EpRow({ icon, trailing, children, className, ...props }: React.HTMLAttributes<HTMLDivElement> & { icon?: React.ReactNode; trailing?: React.ReactNode }) {
  return (
    <div className={cn(EP.row, EP.settingsRow, className)} {...props}>
      {icon ? <span aria-hidden className="flex h-6 w-6 shrink-0 items-center justify-center text-emerald-pearl-emerald-green">{icon}</span> : null}
      <div className="min-w-0 flex-1">{children}</div>
      {trailing}
    </div>
  )
}

export function EpTag({ children, className }: { children: React.ReactNode; className?: string }) {
  return <span className={cn(EP.tag, className)}>{children}</span>
}

export function EpMark({ className, variant = 'tile' }: { className?: string; variant?: 'tile' | 'chevron' }) {
  const glyph = (size: number) => (
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1000 1000" aria-hidden="true" focusable="false" width={size} height={size}>
      <polygon points="180.0,258.6 361.9,258.6 565.9,515.1 310.5,796.6 226.7,796.6 443.2,517.3" fill="#B7D987" />
      <polygon points="434.1,203.4 616.0,203.4 820.0,460.0 582.4,720.2 498.6,720.2 697.4,462.1" fill="#FFFFFF" />
    </svg>
  )
  if (variant === 'chevron') {
    return (
      <span aria-hidden className={cn('flex h-[25px] w-[25px] items-center justify-center rounded-[8px] bg-emerald-pearl-deep-emerald', className)}>
        {glyph(25)}
      </span>
    )
  }
  return <span aria-hidden className={cn('flex h-8 w-8 items-center justify-center rounded-lg bg-emerald-pearl-deep-emerald', className)}>{glyph(32)}</span>
}
