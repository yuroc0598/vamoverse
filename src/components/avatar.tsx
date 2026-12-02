import Image from 'next/image'
import { cn } from '@/lib/utils'

export function Avatar({ name, photoUrl, size = 40, className }: { name: string; photoUrl?: string | null; size?: number; className?: string }) {
  const initials = name.trim().split(/\s+/).slice(0, 2).map((p) => p[0]?.toUpperCase() ?? '').join('')
  const style = { width: size, height: size }
  if (photoUrl) return <Image src={photoUrl} alt="" width={size} height={size} unoptimized className={cn('shrink-0 rounded-full object-cover', className)} style={style} />
  return (
    <span aria-hidden className={cn('flex shrink-0 items-center justify-center rounded-full bg-gray-100 text-xs font-semibold text-muted-foreground', className)} style={style}>{initials}</span>
  )
}
