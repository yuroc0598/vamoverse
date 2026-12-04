import Link from 'next/link'
import { cn } from '@/lib/utils'
import { buttonVariants } from './ui/button'

export function PageHeader({ title, description, actions, light = false }: { title: string; description?: React.ReactNode; actions?: React.ReactNode; light?: boolean }) {
  return (
    <div className="mb-6 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
      <div>
        <h1 className={light ? 'text-[clamp(1.5rem,3.4vw,2.15rem)] font-[760] leading-[1.12] tracking-[-0.045em]' : 'text-2xl font-bold'}>{title}</h1>
        {description && <p className="mt-1 text-sm text-muted-foreground">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </div>
  )
}

export function Section({ title, description, actions, children, className, id }: {
  title: string; description?: React.ReactNode; actions?: React.ReactNode; children: React.ReactNode; className?: string; id?: string
}) {
  return (
    <section id={id} className={cn('rounded-2xl border bg-white p-5 shadow-sm', className)}>
      <div className="mb-4 flex items-start justify-between gap-3">
        <div>
          <h2 className="font-semibold">{title}</h2>
          {description && <p className="mt-0.5 text-sm text-muted-foreground">{description}</p>}
        </div>
        {actions}
      </div>
      {children}
    </section>
  )
}

export function EmptyState({ title, description, action }: { title: string; description?: string; action?: { href: string; label: string } }) {
  return (
    <div className="rounded-2xl border border-dashed bg-white p-8 text-center">
      <p className="font-medium">{title}</p>
      {description && <p className="mt-1 text-sm text-muted-foreground">{description}</p>}
      {action && (
        <Link href={action.href} className={buttonVariants({ size: 'sm', className: 'mt-4' })}>
          {action.label}
        </Link>
      )}
    </div>
  )
}

export function SubNav({ items, active }: { items: { href: string; label: string }[]; active: string }) {
  return (
    <nav className="-mx-4 mb-6 flex gap-1 overflow-x-auto border-b px-4 md:mx-0 md:px-0" aria-label="Section">
      {items.map((item) => (
        <Link key={item.href} href={item.href} aria-current={active === item.href ? 'page' : undefined}
          className={cn('flex min-h-11 shrink-0 items-center whitespace-nowrap border-b-2 px-3 text-sm font-medium',
            active === item.href ? 'border-clay-500 text-foreground' : 'border-transparent text-muted-foreground hover:text-foreground')}>
          {item.label}
        </Link>
      ))}
    </nav>
  )
}
