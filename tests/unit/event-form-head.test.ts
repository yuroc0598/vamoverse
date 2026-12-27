import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

const fresh = readFileSync('src/app/(app)/events/new/page.tsx', 'utf8')
const edit = readFileSync('src/app/(app)/events/[id]/edit/page.tsx', 'utf8')
const form = readFileSync('src/components/events/event-form.tsx', 'utf8')

describe('camp form heads', () => {
  it('new camp and tournament show the round back arrow with the title, back to the calendar', () => {
    expect(fresh).toContain('<BackLink href={back} label={ME_TABS_COPY.calendar} round />')
    expect(fresh).toContain("{kind === 'match' ? 'New tournament' : 'New camp'}")
    expect(fresh).toContain('`/calendar?date=${query.date}`')
    expect(fresh).not.toContain('Saved as a draft')
  })

  it('edit shows Edit with the camp name below, back to the camp page', () => {
    expect(edit).toContain('<BackLink href={`/events/${event.id}`} label={event.title} round />')
    expect(edit).toContain(': \'Edit\'}</h1>')
    expect(edit).toContain(': event.title}</p>')
  })

  it('cancel on a new form goes where the arrow goes', () => {
    expect(form).toContain('cancelHref =')
    expect(form).toContain("initial ? `/events/${initial.eventId}` : cancelHref")
    expect(fresh).toContain('cancelHref={back}')
  })
})
