import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { CalendarHeader, MoreMenu } from '@/components/calendar-card'

const items = [{ href: '/me/public-page#courts', label: 'Courts' }, { href: '/calendar/gap?view=day&date=2026-12-05', label: 'Time between lessons' }]
const menu = (look?: 'coach') => renderToStaticMarkup(createElement(MoreMenu, { items, look }))
const decode = (text: string) => text.replace(/&amp;/g, '&').replace(/&#x27;/g, "'").replace(/&quot;/g, '"')
const panel = (html: string) => decode(/<div class="(absolute [^"]*)">/.exec(html)![1])
const links = (html: string) => [...html.matchAll(/<a class="([^"]*)" href="([^"]+)">(.*?)<\/a>/g)].map((m) => ({ cls: decode(m[1]), href: decode(m[2]), text: m[3].replace(/<svg.*?<\/svg>/g, '') }))

describe('the shared More menu', () => {
  it('keeps its default markup exactly: white panel, plain links, no icon and nothing responsive-dark', () => {
    const html = menu()
    expect(panel(html)).toBe('absolute right-0 z-30 mt-2 w-56 max-w-[calc(100vw-2rem)] rounded-xl border bg-white p-1 shadow-lg')
    expect(links(html)).toEqual(items.map((i) => ({ cls: 'flex min-h-11 items-center rounded-lg px-3 text-sm hover:bg-gray-50', href: i.href, text: i.label })))
    expect(html).not.toContain('<svg')
    expect(html).not.toContain('max-md')
    expect(menu(undefined)).toBe(html)
  })

  it('the default header still renders the default menu, and the coach opt-in renders the dark mobile one', () => {
    const header = (look?: 'coach') => renderToStaticMarkup(CalendarHeader({ today: null, addItems: [], moreItems: items, moreLook: look }) as never)
    expect(header()).not.toContain('max-md')
    expect(header()).toContain(panel(menu()))
    expect(header('coach')).toContain('max-md:bg-[#343437]')
  })
})

describe('the coach Calendar More menu look', () => {
  const html = menu('coach')

  it('is the compact dark popup below the md breakpoint: 205px wide, #343437, white text, caret, 15px items, 11px insets, 7px corners', () => {
    const classes = panel(html).split(' ')
    for (const token of ['max-md:w-[205px]', 'max-md:bg-[#343437]', 'max-md:text-white', "max-md:before:content-['']", 'max-md:before:rotate-45', 'max-md:before:right-4', 'max-md:before:bg-[#343437]', 'max-md:before:h-3', 'max-md:before:w-3', 'mt-2']) expect(classes, token).toContain(token)
    for (const item of links(html)) {
      const tokens = item.cls.split(' ')
      for (const token of ['min-h-11', 'max-md:text-[22px]', 'max-md:leading-[30px]', 'max-md:py-2', 'max-md:px-[11px]', 'max-md:rounded-[7px]', 'max-md:gap-2.5', 'max-md:hover:bg-white/10', 'max-md:focus-visible:outline-white']) expect(tokens, token).toContain(token)
    }
  })

  it('draws the divider only between items, inset 41px, and nothing on the first', () => {
    const [first, second] = links(html)
    expect(first.cls).toContain('max-md:[&:not(:first-child)]:after:left-[41px]')
    expect(second.cls).toBe(first.cls)
    expect(first.cls).toContain('max-md:[&:not(:first-child)]:after:bg-white/20')
    expect(first.cls).toContain('max-md:[&:not(:first-child)]:after:h-px')
  })

  it('keeps the desktop look: the md classes restore the white panel, the 224px width and the plain links', () => {
    const classes = panel(html).split(' ')
    for (const token of ['md:w-56', 'md:border', 'md:bg-white', 'md:shadow-lg', 'rounded-xl', 'p-1', 'right-0', 'z-30']) expect(classes, token).toContain(token)
    for (const item of links(html)) for (const token of ['md:rounded-lg', 'md:px-3', 'md:text-sm', 'md:hover:bg-gray-50']) expect(item.cls.split(' '), token).toContain(token)
  })

  it('adds a decorative 18px icon per item that is hidden from md up and from assistive tech, and keeps the same links, order and text', () => {
    const icons = [...html.matchAll(/<svg[^>]*>/g)].map((m) => m[0])
    expect(icons).toHaveLength(2)
    for (const icon of icons) {
      expect(icon).toContain('aria-hidden="true"')
      expect(icon).toContain('md:hidden')
      expect(icon).toContain('h-[18px] w-[18px]')
    }
    expect(links(html).map(({ href, text }) => ({ href, text }))).toEqual(items.map((i) => ({ href: i.href, text: i.label })))
  })

  it('keeps native details and summary and the same ⋯ trigger', () => {
    expect(html).toMatch(/^<details class="relative"><summary aria-label="More" class="flex h-11 w-11 cursor-pointer list-none items-center justify-center rounded-lg text-xl font-semibold text-\[#9a3412\] hover:bg-\[#fff2e9\]">⋯<\/summary>/)
    expect(html.endsWith('</div></details>')).toBe(true)
    expect(html).not.toContain('role="menu"')
  })
})
