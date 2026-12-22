export function ListSection({ title, children, hideTitle = false }: { title: string; children: React.ReactNode; hideTitle?: boolean }) {
  return (
    <section aria-label={title}>
      <h2 className={hideTitle ? 'sr-only' : 'mb-2 px-1 text-sm font-semibold text-muted-foreground'}>{title}</h2>
      <ul className="divide-y overflow-hidden rounded-2xl border bg-white">{children}</ul>
    </section>
  )
}
