import { describe, expect, it } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { PageHeader } from '@/components/page'
import { Segments } from '@/components/calendar-card'

const LIGHT_TITLE = 'text-[clamp(1.5rem,3.4vw,2.15rem)] font-[760]'
const options = [{ href: '/a', label: 'One', active: true }, { href: '/b', label: 'Two', active: false }]

describe('the new header and segment styling is scoped to Calendar, Chat, Find and Me', () => {
  it('PageHeader keeps its old title style by default and takes the light one only when asked', () => {
    const plain = renderToStaticMarkup(createElement(PageHeader, { title: 'Camps' }))
    expect(plain).toContain('<h1 class="text-2xl font-bold">Camps</h1>')
    expect(plain).not.toContain(LIGHT_TITLE)
    const light = renderToStaticMarkup(createElement(PageHeader, { title: 'Calendar', light: true }))
    expect(light).toContain(LIGHT_TITLE)
    expect(light).not.toContain('text-2xl font-bold')
  })

  it('Segments keep the old filled-pill look by default (Events) and the segmented tabs on mint only when asked (Calendar)', () => {
    const plain = renderToStaticMarkup(createElement(Segments, { options }))
    expect(plain).toContain('inline-flex rounded-xl border bg-white p-1 text-sm')
    expect(plain).toContain('bg-clay-500 text-white')
    expect(plain).not.toContain('border-b-2')
    expect(plain).toContain('role="tablist"')
    expect(plain.match(/role="tab"/g)).toHaveLength(2)
    expect(plain).toContain('aria-selected="true"')
    const light = renderToStaticMarkup(createElement(Segments, { options, light: true }))
    expect(light).toContain('inline-grid auto-cols-fr grid-flow-col gap-1 rounded-xl border border-emerald-pearl-line bg-white p-0.5 text-[0.85rem]')
    expect(light).toContain('bg-emerald-pearl-emerald-green text-white')
    expect(light).not.toContain('bg-clay-500 text-white')
    expect(light.match(/role="tab"/g)).toHaveLength(2)
  })

  it('only the Calendar page opts in; every other PageHeader and Segments user keeps the default', async () => {
    const { readFileSync, readdirSync, statSync } = await import('fs')
    const { join } = await import('path')
    const files: string[] = []
    const walk = (dir: string) => {
      for (const n of readdirSync(dir)) {
        const p = join(dir, n)
        if (statSync(p).isDirectory()) walk(p)
        else if (/\.tsx$/.test(n)) files.push(p)
      }
    }
    walk('src')
    const optsIn = files.filter((f) => /<(PageHeader|Segments) light\b/.test(readFileSync(f, 'utf8'))).sort()
    expect(optsIn).toEqual(['src/app/(app)/calendar/page.tsx'])
    const users = files.filter((f) => /<(PageHeader|Segments)\b/.test(readFileSync(f, 'utf8')))
    expect(users.length).toBeGreaterThan(5)
    const events = readFileSync('src/app/(app)/events/page.tsx', 'utf8')
    expect(events).toMatch(/<Segments options=/)
    expect(events).not.toMatch(/<Segments light/)
  })

  it('Chat and Find take the Emerald page, Me takes its own header, and the shared default is untouched', async () => {
    const { readFileSync } = await import('fs')
    expect(readFileSync('src/components/chat/chat-list.tsx', 'utf8')).toMatch(/<EmeraldPage\b/)
    expect(readFileSync('src/components/find/find-screen.tsx', 'utf8')).toMatch(/<EmeraldPage\b/)
    expect(readFileSync('src/app/(app)/me/page.tsx', 'utf8')).not.toContain('<EmeraldPage')
    expect(readFileSync('src/app/(app)/me/page.tsx', 'utf8')).toContain('<MeHeader')
  })
})
