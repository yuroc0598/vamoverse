"use client"
import { useEffect } from 'react'
import { CALENDAR_RETURN_COOKIE, CALENDAR_VIEW_COOKIE, type CalendarView } from '@/lib/calendar-view'

export function RememberView({ view, date, who }: { view: CalendarView; date: string; who: string | null }) {
  useEffect(() => {
    document.cookie = `${CALENDAR_VIEW_COOKIE}=${view}; path=/; max-age=31536000; samesite=lax`
    document.cookie = `${CALENDAR_RETURN_COOKIE}=${date}|${who ?? ''}; path=/; max-age=31536000; samesite=lax`
  }, [view, date, who])
  return null
}
