import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

const form = readFileSync('src/components/events/event-form.tsx', 'utf8')
const actions = readFileSync('src/app/(app)/events/event-actions.tsx', 'utf8')
const page = readFileSync('src/app/(app)/events/[id]/page.tsx', 'utf8')
const edit = readFileSync('src/app/(app)/events/[id]/edit/page.tsx', 'utf8')

describe('draft save', () => {
  it('sends only priced options and a filled figure on create', () => {
    expect(form).toContain('options.filter((o) => free || o.priceCents !== null)')
    expect(form).toContain('figure !== null')
    expect(form).toContain('optionsOrNone')
  })
  it('leaves empty days and spots out of a new draft', () => {
    expect(form).toContain('f.startDate && f.endDate ? { schedule:')
    expect(form).toContain('capacity: num(f.capacity)')
  })
  it('starts divisions at 16 players', () => {
    expect(form.match(/'16'/g)?.length).toBe(2)
  })
  it('blocks publishing a tournament without divisions', () => {
    expect(actions).toContain('blockMessage')
    expect(page).toContain("Add a division name.")
  })
  it('leaves the price row out when nothing is priced', () => {
    expect(page).toContain('const priceText = coachEventPriceText(')
  })
  it('shows Edit on tournament drafts only', () => {
    expect(page).toContain("e.kind !== 'match' || e.status === 'draft'")
  })
  it('opens the form with the missing sentence when publish is blocked', () => {
    expect(actions).toContain("edit?missing=")
    expect(actions).toContain("e.reason === 'incomplete'")
  })
  it('hides group message and export on drafts', () => {
    expect(page).toContain("e.status !== 'draft'")
    expect(page).toContain('isDraft={e.status ===')
  })
  it('edits drafts with the full form', () => {
    expect(form).toContain("initial?.status === 'draft'")
    expect(form).toContain('{fullForm && (')
    expect(edit).toContain('status: event.status')
  })
  it('warns under priceless divisions and names them after saving', () => {
    expect(form).toContain('Not saved yet. Add a price, or make it free.')
    expect(form).toContain('Draft saved, without')
  })
  it('shows the missing sentence over the buttons and scrolls to it', () => {
    expect(form).toContain("const targets: [string, string][] = [['division', 'form-price'], ['day', 'form-days'], ['time', 'form-days'], ['place', 'form-basics'], ['name', 'form-basics'], ['spots', 'form-who'], ['price', 'form-price']]")
    expect(form).toContain("id=\"form-price\"")
    expect(form).toContain('scrollIntoView')
  })
})
