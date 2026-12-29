import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { describe, expect, it } from 'vitest'
import { APP_ROUTES, WEB_ONLY_PAGES, matchAppRoute } from '@/lib/app-routes'
import { appResources } from '../../scripts/api-catalog'

function files(dir: string, ending: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    return statSync(path).isDirectory() ? files(path, ending) : path.endsWith(ending) ? [path] : []
  })
}

describe('the texts and routes the iPhone app carries', () => {
  it('are up to date (run `npm run api:catalog` after changing a text or a route)', () => {
    for (const [file, expected] of Object.entries(appResources())) expect(readFileSync(file, 'utf8') === expected, `${file} is stale`).toBe(true)
  })

  it('have every text the app cannot start without', () => {
    const swift = readFileSync('ios-native/VamoKit/Sources/VamoKit/Labels.swift', 'utf8')
    const raw = swift.match(/private struct Raw: Decodable \{([\s\S]*?)\n {4}\}/)?.[1] ?? ''
    const needed = [...raw.matchAll(/let (\w+): [^\n]*[^?\n]\n/g)].map((m) => m[1])
    const strings = Object.entries(appResources()).find(([file]) => file.endsWith('strings.json'))?.[1] ?? '{}'
    expect(needed.length).toBeGreaterThan(30)
    expect(needed.filter((name) => !(name in JSON.parse(strings).labels))).toEqual([])
  })
})

describe('the route table', () => {
  const plain = (pattern: string) => pattern.replace(/:[^/]+/g, ':')

  it('knows every page of the website, or marks it web-only', () => {
    const pages = files('src/app', '/page.tsx').map((page) => {
      const segments = relative('src/app', page).split('/').slice(0, -1).filter((s) => !/^\(.*\)$/.test(s))
      return `/${segments.map((s) => s.replace(/^\[(.+)\]$/, ':$1')).join('/')}`
    })
    const known = new Set([...APP_ROUTES.map((r) => plain(r.pattern)), ...WEB_ONLY_PAGES.map(plain)])
    expect(pages.length).toBeGreaterThan(25)
    expect(pages.filter((page) => !known.has(plain(page))), 'add these pages to src/lib/app-routes.ts').toEqual([])
  })

  it('knows every link the server writes into messages, e-mails and payment pages', () => {
    const links = new Set<string>()
    for (const file of files('backend/app', '.py')) {
      const source = readFileSync(file, 'utf8')
      const found = [...source.matchAll(/(?:"link": |\blink=)f?"([^"]*)"/g), ...source.matchAll(/\{(?:settings\.)?app_url\(\)\}(\/[^"\s]*)"/g), ...source.matchAll(/return f"(\/[^"\s]*)"/g)]
      for (const [, link] of found) links.add(link.replace(/\{(?:settings\.)?app_url\(\)\}/g, '').replace(/\/\{[^}]*\}/g, '/x').replace(/([=:])\{[^}]*\}/g, '$1x').replace(/\{[^}]*\}/g, ''))
    }
    const webOnly = WEB_ONLY_PAGES.map((page) => new RegExp(`^${page.replace(/:[^/]+/g, '[^/]+')}$`))
    const elsewhere = (link: string) => /^\/(api|oauth2)\//.test(link) || link === '/api/mcp' || webOnly.some((page) => page.test(new URL(link, 'https://app.invalid').pathname))
    expect(links.size).toBeGreaterThan(20)
    expect([...links].filter((link) => !elsewhere(link) && !matchAppRoute(link)), 'add these to src/lib/app-routes.ts').toEqual([])
  })

  it('finds the page, its id and the settings in the address that a screen reads', () => {
    expect(matchAppRoute('/b/bkg_1?t=abc&paid=1&utm=x')).toMatchObject({ route: { screen: 'booking' }, params: { id: 'bkg_1' }, query: { t: 'abc', paid: '1' } })
    expect(matchAppRoute('https://vamoverse.app/offerings/new')?.route.screen).toBe('offeringNew')
    expect(matchAppRoute('/offerings/off_1')).toMatchObject({ route: { screen: 'offering' }, params: { id: 'off_1' } })
    expect(matchAppRoute('/settings')?.route.screen).toBe('settings')
    expect(matchAppRoute('/admin')?.route.target).toBe('safari')
    expect(matchAppRoute('/nope/1')).toBeNull()
    expect(matchAppRoute('/dev/simulate')).toBeNull()
  })
})
