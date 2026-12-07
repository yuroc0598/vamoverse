import { describe, expect, it } from 'vitest'
import CalendarWeekPage from '@/app/(app)/calendar/week/[start]/page'

async function target(start: string): Promise<string> {
  try {
    await CalendarWeekPage({ params: Promise.resolve({ start }) })
  } catch (error) {
    const digest = (error as { digest?: string }).digest ?? ''
    if (digest.startsWith('NEXT_REDIRECT')) return digest.split(';')[2]
    throw error
  }
  throw new Error('the Week route did not redirect')
}

describe('/calendar/week/:start', () => {
  it('opens the Calendar Week for a real date', async () => {
    expect(await target('2026-12-09')).toBe('/calendar?view=week&date=2026-12-09')
  })

  it('opens this week for anything that is not a real calendar date', async () => {
    for (const start of ['garbage', '2026-1-1', '2026-02-30', '2026-13-01', '0000-00-00', '2026-12-09x']) {
      expect(await target(start)).toBe('/calendar?view=week')
    }
  })
})
