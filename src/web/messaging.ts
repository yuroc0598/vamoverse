import { WEEKDAY_LABELS } from '@/lib/format'

function clock(time: string): string {
  const [h, m] = time.split(':').map(Number)
  const hour = h % 12 || 12
  return `${hour}${m ? `:${String(m).padStart(2, '0')}` : ''} ${h < 12 ? 'AM' : 'PM'}`
}

export const weeklyText = (weekdays: number[], startTime: string) => `${weekdays.map((d) => WEEKDAY_LABELS[d]).join('/')} ${clock(startTime)}`
