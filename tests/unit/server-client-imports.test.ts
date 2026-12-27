import { existsSync, readFileSync, readdirSync, statSync } from 'fs'
import { dirname, join, normalize } from 'path'
import { describe, expect, it } from 'vitest'

const ENTRY = /^(page|layout|route|template|default|loading|not-found|sitemap|robots|manifest|opengraph-image|icon)\.tsx?$/
const files = (dir: string): string[] => readdirSync(dir).flatMap((name) => {
  const path = join(dir, name)
  return statSync(path).isDirectory() ? files(path) : [path]
})
const sources = new Map<string, string>()
const read = (path: string): string => {
  const known = sources.get(path)
  if (known !== undefined) return known
  const text = readFileSync(path, 'utf8')
  sources.set(path, text)
  return text
}
const isClient = (path: string): boolean => /^\s*['"]use client['"]/.test(read(path))
const resolve = (from: string, target: string): string | null => {
  const base = target.startsWith('@/') ? join('src', target.slice(2)) : target.startsWith('.') ? normalize(join(dirname(from), target)) : null
  if (!base) return null
  return [base, `${base}.ts`, `${base}.tsx`, join(base, 'index.ts'), join(base, 'index.tsx')].find((path) => existsSync(path) && statSync(path).isFile()) ?? null
}
const imports = (path: string): { target: string; names: string[] }[] =>
  [...read(path).matchAll(/^(?:import|export)\s+(?!type\s)([^'"]*?)\s*from\s+['"]([^'"]+)['"]|\b(?:import|require)\(\s*['"]([^'"]+)['"]\s*\)/gm)].flatMap(([, clause, target, lazy]) => {
    if (lazy) return [{ target: lazy, names: ['*'] }]
    const listed = (clause.match(/\{([^}]*)\}/)?.[1] ?? '').split(',').map((name) => name.trim()).filter(Boolean)
    const named = listed.filter((name) => !name.startsWith('type ')).map((name) => name.split(/\s+as\s+/)[0])
    const whole = clause.replace(/\{[^}]*\}/, '').split(',').map((name) => name.trim()).filter(Boolean)
    return listed.length && !named.length && !whole.length ? [] : [{ target, names: [...named, ...whole] }]
  })
const isComponent = (name: string): boolean => /^[A-Z]/.test(name) && /[a-z]/.test(name)

describe('what the server takes from a client file', () => {
  it('is only a component: a function or a value from there breaks the page when it opens', () => {
    const queue = files('src/app').filter((path) => ENTRY.test(path.split('/').at(-1)!) && !isClient(path))
    const seen = new Set(queue)
    const wrong: string[] = []
    for (let path = queue.pop(); path; path = queue.pop()) {
      for (const { target, names } of imports(path)) {
        const found = resolve(path, target)
        if (!found) continue
        if (isClient(found)) {
          for (const name of names) if (!isComponent(name)) wrong.push(`${path} takes ${name} from ${found}`)
        } else if (!seen.has(found)) {
          seen.add(found)
          queue.push(found)
        }
      }
    }
    expect(seen.size).toBeGreaterThan(200)
    expect(wrong).toEqual([])
  })
})
