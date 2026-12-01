"use client"
import { useEffect } from 'react'
import { CALENDAR_VIEW_COOKIE, type CalendarView } from '@/lib/calendar-view'

export function RememberView({ view }: { view: CalendarView }) {
  useEffect(() => { document.cookie = `${CALENDAR_VIEW_COOKIE}=${view}; path=/; max-age=31536000; samesite=lax` }, [view])
  return null
}
