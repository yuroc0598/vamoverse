import { describe, expect, it } from 'vitest'

const target = (run: () => unknown): string | null => {
  try {
    run()
  } catch (error) {
    const digest = (error as { digest?: unknown }).digest
    return typeof digest === 'string' ? digest.split(';')[2] ?? null : null
  }
  return null
}

describe('retired pages keep their address and land on Calendar', () => {
  it('sends the old Notifications, Today and Schedule pages to Calendar', async () => {
    const { default: Notifications } = await import('@/app/(app)/notifications/page')
    const { default: Today } = await import('@/app/(app)/today/page')
    const { default: Schedule } = await import('@/app/(app)/schedule/page')
    expect(target(Notifications)).toBe('/calendar')
    expect(target(Today)).toBe('/calendar')
    expect(target(Schedule)).toBe('/calendar')
  })

  it('sends the old Getting paid settings page to How you get paid', async () => {
    const { default: GettingPaid } = await import('@/app/(app)/settings/getting-paid/page')
    expect(target(GettingPaid)).toBe('/money/how-i-get-paid')
  })
})
