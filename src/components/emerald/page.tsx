import Link from 'next/link'
import { ChevronLeft } from 'lucide-react'
import { HistoryBack } from '@/components/history-back'
import { cn } from '@/lib/utils'
import { EP, type EpHeaderSize, type EpTitleSize } from './styles'

export type EpTone = 'mint' | 'grey' | 'dark' | 'bar'

export function EpBarBack({ href, label, className, ...props }: Omit<React.ComponentProps<typeof Link>, 'href' | 'aria-label' | 'children'> & { href: string; label: string }) {
  return (
    <HistoryBack href={href} label={label} className={cn(EP.barBack, className)} {...props}>
      <ChevronLeft aria-hidden className="h-6 w-6" />
    </HistoryBack>
  )
}

export function EmeraldHeader({ title, size = 'list', titleSize = 'large', back, actions, children, className }: {
  title: React.ReactNode
  size?: EpHeaderSize
  titleSize?: EpTitleSize
  back?: React.ReactNode
  actions?: React.ReactNode
  children?: React.ReactNode
  className?: string
}) {
  return (
    <header data-ep-header className={cn(EP.header.base, EP.header[size], className)}>
      {back}
      <h1 className={cn('min-w-0 flex-1', EP.title[titleSize])}>{title}</h1>
      {actions ? <div className="flex shrink-0 items-center gap-2">{actions}</div> : null}
      {children}
    </header>
  )
}

export function EmeraldSheet({ children, className, layout = 'default' }: { children: React.ReactNode; className?: string; layout?: 'default' | 'auth' }) {
  return <div data-ep-sheet className={cn(EP.sheet, layout === 'auth' && EP.sheetAuth, className)}>{children}</div>
}

export function EmeraldPage({ title, size = 'list', titleSize = 'large', tone = 'mint', brand, back, actions, controls, pinned, footer, sheetLayout = 'default', children, className }: {
  title: React.ReactNode
  size?: EpHeaderSize
  titleSize?: EpTitleSize
  tone?: EpTone
  back?: React.ReactNode
  actions?: React.ReactNode
  brand?: React.ReactNode
  sheetLayout?: 'default' | 'auth'
  controls?: React.ReactNode
  pinned?: React.ReactNode
  footer?: React.ReactNode
  children?: React.ReactNode
  className?: string
}) {
  const pinnedBg = tone === 'dark' ? 'bg-ep-hero-dark text-emerald-pearl-text-on-green' : tone === 'bar' ? 'bg-emerald-pearl-page text-emerald-pearl-text-on-white' : 'bg-ep-hero text-emerald-pearl-text-on-white'
  const pin = pinned ? <div data-ep-pinned className={cn(EP.pinned, pinnedBg)}>{pinned}</div> : null
  if (tone === 'bar') {
    return (
      <div data-ep-page className={cn(EP.shellGrey, className)}>
        {pin}
        <div data-ep-header className={EP.bar}>
          {back}
          <h1 className={EP.barTitle}>{title}</h1>
          {actions ? <div className="flex shrink-0 items-center gap-2">{actions}</div> : <span aria-hidden className="w-11 shrink-0" />}
        </div>
        <EmeraldSheet layout={sheetLayout} className={EP.sheetGrey}>{children}</EmeraldSheet>
        {footer}
      </div>
    )
  }
  const shell = tone === 'mint' ? EP.shell : EP.shellGrey
  const hero = tone === 'dark' ? EP.heroDark : EP.hero
  const sheet = tone === 'mint' ? EP.sheet : tone === 'grey' ? EP.sheetGrey : EP.sheetDark
  return (
    <div data-ep-page className={cn(shell, className)}>
      {pin}
      <div className={hero}>
        {brand ? <div data-ep-brand className="px-4 pt-[27px]">{brand}</div> : null}
        <EmeraldHeader title={title} size={size} titleSize={titleSize} back={back} actions={actions} />
        {controls ? <div data-ep-controls className={EP.controls}>{controls}</div> : null}
      </div>
      <EmeraldSheet layout={sheetLayout} className={sheet}>{children}</EmeraldSheet>
      {footer}
    </div>
  )
}
