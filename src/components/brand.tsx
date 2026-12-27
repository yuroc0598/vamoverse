import Link from 'next/link'

function MarkOnLight({ className }: { className?: string }) {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1000 1000" aria-hidden="true" focusable="false" className={className}>
      <polygon points="80.0,183.2 318.7,183.2 586.5,519.9 251.2,889.3 141.3,889.3 425.5,522.6" fill="#479B7A" />
      <polygon points="413.4,110.7 652.2,110.7 920.0,447.5 608.1,789.0 498.2,789.0 759.1,450.3" fill="#124B3D" />
    </svg>
  )
}

function MarkOnDark({ className }: { className?: string }) {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1000 1000" aria-hidden="true" focusable="false" className={className}>
      <polygon points="80.0,183.2 318.7,183.2 586.5,519.9 251.2,889.3 141.3,889.3 425.5,522.6" fill="#B7D987" />
      <polygon points="413.4,110.7 652.2,110.7 920.0,447.5 608.1,789.0 498.2,789.0 759.1,450.3" fill="#FFFFFF" />
    </svg>
  )
}

export function MarkIcon({ className }: { className?: string }) {
  return <MarkOnLight className={className} />
}

export function Logo({ href = '/', onDark = false }: { href?: string; onDark?: boolean }) {
  return (
    <Link href={href} className="flex items-center gap-2 font-bold" aria-label="Vamoverse home">
      {onDark ? <MarkOnDark className="h-8 w-8" /> : <MarkOnLight className="h-8 w-8" />}
      <span>Vamoverse</span>
    </Link>
  )
}

export function CenteredPage({ children }: { children: React.ReactNode }) {
  return (
    <main className="flex min-h-screen flex-col items-center justify-center gap-6 p-6">
      <Logo />
      <div className="w-full max-w-md">{children}</div>
    </main>
  )
}
