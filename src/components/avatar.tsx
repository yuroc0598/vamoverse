"use client"
import { useState } from 'react'
import Image from 'next/image'
import { photoSrc } from '@/lib/photo-src'
import { cn } from '@/lib/utils'

export function initialsOf(name: string): string {
  return name.trim().split(/\s+/).slice(0, 2).map((p) => p[0]?.toUpperCase() ?? '').join('')
}

export function Avatar({ name, photoUrl, size = 40, className, shape = 'round' }: { name: string; photoUrl?: string | null; size?: number; className?: string; shape?: 'round' | 'square' }) {
  const [failed, setFailed] = useState<string | null>(null)
  const initials = initialsOf(name)
  const square = shape === 'square'
  const style = { width: size, height: size, ...(square ? { borderRadius: size >= 64 ? 12 : size >= 56 ? 9 : 7 } : {}) }
  const round = square ? '' : 'rounded-full'
  const src = photoSrc(photoUrl)
  if (src && failed !== src) return <Image src={src} alt="" width={size} height={size} unoptimized referrerPolicy="same-origin" onError={() => setFailed(src)} className={cn('shrink-0 object-cover', round, className)} style={style} />
  return (
    <span aria-hidden className={cn('flex shrink-0 items-center justify-center bg-gray-100 text-xs font-semibold text-muted-foreground', round, className)} style={style}>{initials}</span>
  )
}
