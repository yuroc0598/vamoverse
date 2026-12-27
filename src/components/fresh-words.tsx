export function FreshWords({ children }: { children: string }) {
  return <span key={children} className="w-full text-center">{children}</span>
}
