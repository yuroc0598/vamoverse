export const TAB_BAR_HEIGHT_VAR = '--tab-bar-height'

interface Sized { getBoundingClientRect(): { height: number } }
interface Root { style: { setProperty(name: string, value: string): void; removeProperty(name: string): unknown } }
interface Observer { observe(target: unknown): void; disconnect(): void }

export function observeTabBarHeight(bar: Sized | null, root: Root, Observe?: new (callback: () => void) => Observer): () => void {
  if (!bar) return () => undefined
  const measure = () => {
    const height = bar.getBoundingClientRect().height
    if (Number.isFinite(height) && height > 0) root.style.setProperty(TAB_BAR_HEIGHT_VAR, `${height}px`)
    else root.style.removeProperty(TAB_BAR_HEIGHT_VAR)
  }
  measure()
  const observer = Observe ? new Observe(measure) : null
  observer?.observe(bar)
  return () => {
    observer?.disconnect()
    root.style.removeProperty(TAB_BAR_HEIGHT_VAR)
  }
}
