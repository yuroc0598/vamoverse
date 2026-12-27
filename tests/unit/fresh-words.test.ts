import { createElement } from 'react'
import { readFileSync } from 'fs'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { FreshWords } from '@/components/fresh-words'

const FORMS = {
  'src/components/slot-booking.tsx': "<FreshWords>{busy ? 'Booking…' : bookLabel}</FreshWords></Button>",
  'src/components/offer-sheet.tsx': "<FreshWords>{pending ? 'Booking…' : confirmLabel}</FreshWords></Button>",
  'src/components/invite-sheet.tsx': '<FreshWords>{pending ? INVITE_COPY.booking : confirmLabel}</FreshWords></Button>',
  'src/app/(public)/s/[id]/book-panel.tsx': "'Book and ask' : bookLabel}</FreshWords></Button>",
  'src/app/(public)/e/[id]/signup-form.tsx': 'EVENT_COPY.register : EVENT_COPY.registerAndPay}</FreshWords>',
}

describe('the words of a button that change with the way to pay', () => {
  it('come as a new piece of text every time, because Safari keeps the old words on a button that sticks to the bottom', () => {
    const card = FreshWords({ children: 'Book · $93' })
    const venmo = FreshWords({ children: 'I’ve sent it' })
    expect([card.key, venmo.key]).toEqual(['Book · $93', 'I’ve sent it'])
    expect(renderToStaticMarkup(createElement(FreshWords, null, 'Book'))).toBe('<span class="w-full text-center">Book</span>')
  })

  it.each(Object.entries(FORMS))('%s uses it', (file, line) => {
    expect(readFileSync(file, 'utf8')).toContain(line)
  })
})
