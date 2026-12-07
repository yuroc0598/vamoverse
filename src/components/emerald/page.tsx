import { cn } from '@/lib/utils'
import { EP, type EpHeaderSize, type EpTitleSize } from './styles'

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

export function EmeraldPage({ title, size = 'list', titleSize = 'large', brand, back, actions, controls, footer, sheetLayout = 'default', children, className }: {
  title: React.ReactNode
  size?: EpHeaderSize
  titleSize?: EpTitleSize
  back?: React.ReactNode
  actions?: React.ReactNode
  brand?: React.ReactNode
  sheetLayout?: 'default' | 'auth'
  controls?: React.ReactNode
  footer?: React.ReactNode
  children?: React.ReactNode
  className?: string
}) {
  return (
    <div data-ep-page className={cn(EP.shell, className)}>
      <div className={EP.hero}>
        {brand ? <div data-ep-brand className="px-4 pt-[27px]">{brand}</div> : null}
        <EmeraldHeader title={title} size={size} titleSize={titleSize} back={back} actions={actions} />
        {controls ? <div data-ep-controls className={EP.controls}>{controls}</div> : null}
      </div>
      <EmeraldSheet layout={sheetLayout}>{children}</EmeraldSheet>
      {footer}
    </div>
  )
}
