import { HOLD_COPY } from '@/lib/format'
import { formatTime } from '@/lib/time'

export interface HeldNotice { expiresAt: Date; text: string; payLabel: string; letGoLabel: string }

export function heldNotice(expiresAt: Date | null, timeZone: string): HeldNotice | null {
  if (!expiresAt || new Date(expiresAt).getTime() <= Date.now()) return null
  const time = formatTime(new Date(expiresAt), timeZone).replace(/\u202f/g, ' ')
  return { expiresAt, text: HOLD_COPY.held.replace('{time}', time), payLabel: HOLD_COPY.payNow, letGoLabel: HOLD_COPY.letGo }
}
