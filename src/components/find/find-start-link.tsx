"use client"
import Link from 'next/link'
import type { ComponentProps } from 'react'
import { clearFind } from '@/lib/find-memory'

export function FindStartLink(props: ComponentProps<typeof Link>) {
  return <Link {...props} onClick={clearFind} />
}
