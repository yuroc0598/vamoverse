"use client"
import { useEffect } from 'react'

export function RememberView({ view }: { view: 'day' | 'week' }) {
  useEffect(() => { document.cookie = `calendar_view=${view}; path=/; max-age=31536000; samesite=lax` }, [view])
  return null
}
