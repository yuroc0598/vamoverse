import { redirect } from 'next/navigation'
import { calendarHref } from '@/lib/calendar-view'

export default async function CalendarWeekPage({ params }: { params: Promise<{ start: string }> }) {
  const { start } = await params
  redirect(calendarHref({ view: 'week', date: /^\d{4}-\d{2}-\d{2}$/.test(start) ? start : undefined }))
}
