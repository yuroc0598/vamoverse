import { redirect } from 'next/navigation'
import { calendarHref } from '@/lib/calendar-view'

function isRealDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const at = new Date(`${value}T00:00:00Z`)
  return !Number.isNaN(at.getTime()) && at.toISOString().slice(0, 10) === value
}

export default async function CalendarWeekPage({ params }: { params: Promise<{ start: string }> }) {
  const { start } = await params
  redirect(calendarHref({ view: 'week', date: isRealDate(start) ? start : undefined }))
}
