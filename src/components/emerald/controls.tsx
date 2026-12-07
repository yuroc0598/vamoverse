import { forwardRef } from 'react'
import { Search } from 'lucide-react'
import { cn } from '@/lib/utils'
import { EP, epButton, epChip, type EpButtonProps, type EpChipProps } from './styles'

export const EpButton = forwardRef<HTMLButtonElement, React.ButtonHTMLAttributes<HTMLButtonElement> & EpButtonProps>(
  function EpButton({ className, surface, variant, type = 'button', ...props }, ref) {
    return <button ref={ref} type={type} className={cn(epButton({ surface, variant }), className)} {...props} />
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
