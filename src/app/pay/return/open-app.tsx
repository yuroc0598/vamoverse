"use client"
import { useEffect } from 'react'

export function OpenApp({ href, label }: { href: string; label: string }) {
  useEffect(() => { window.location.href = href }, [href])
  return (
    <a href={href} className="flex h-11 w-full items-center justify-center rounded-xl bg-clay-500 text-sm font-semibold text-white hover:bg-clay-600">{label}</a>
  )
}
