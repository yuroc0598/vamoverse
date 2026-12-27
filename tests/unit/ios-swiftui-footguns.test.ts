import { readdirSync, readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

// iOS SwiftUI footguns (build 74, permanent gate). Scans ios-native/Vamoverse/*.swift:
// Rule A: a string/expression-title Button with a trailing action closure
//   (Button("..."/expr) { ... }, no `label:`) followed by a .frame(width/...)
//   WITHOUT .buttonStyle(.bordered...), EPButtonStyle or EPProminent. A width frame on a plain
//   button sizes the label, not the control: the tap target and the visual disagree.
// Rule B: a SwiftUI view (struct) that attaches .confirmationDialog( while also
//   embedding RowActionBar( (whose choosing state presents its own .alert) or
//   constructing RowAction(..., choices: ...). Two stacked presentations on one
//   view: SwiftUI silently drops one.
// Sequencing: each entry below is a 74-17(1) known — the fix bank deletes the
// entries it repairs. A known that matches nothing FAILS (stale pin): remove it
// with the fix, never silence it.

const DIR = 'ios-native/Vamoverse'

const KNOWN_A: string[] = [
  "ios-native/Vamoverse/CalendarDayGrid.swift :: CalendarDayGridScreen :: Button(CalendarGridCopy.retry)",
  "ios-native/Vamoverse/CrewScreen.swift :: StudentsScreen :: Button(selecting ? \"Done\" : \"Select\")",
  "ios-native/Vamoverse/EventInviteSearch.swift :: EventInviteSearch :: Button(\"Done\")",
  "ios-native/Vamoverse/EventInviteSearch.swift :: EventInviteSearch :: Button(\"Invite\")",
  "ios-native/Vamoverse/InviteKidsChooser.swift :: InviteKidsChooser :: Button(\"Done\")",
  "ios-native/Vamoverse/MeScreen.swift :: PhotoButton :: Button(\"Camera unavailable\")",
  "ios-native/Vamoverse/MeScreen.swift :: PhotoButton :: Button(\"Cancel\", role: .cancel)",
  "ios-native/Vamoverse/MeScreen.swift :: PhotoButton :: Button(\"Choose from library\")",
  "ios-native/Vamoverse/MeScreen.swift :: PhotoButton :: Button(\"Take photo\")",
  "ios-native/Vamoverse/MeScreen.swift :: PhotoButton :: Button(Labels.shared.photoCopy(\"remove\", fallback: \"Rem)",
  "ios-native/Vamoverse/OfferingScreens.swift :: OfferingForm :: Button(Labels.shared.weekdays[day])",
  "ios-native/Vamoverse/OfferingScreens.swift :: OfferingForm :: Button(offering == nil ? (saving ? (forSomeone ? \"Sendi)",
]

const KNOWN_B: string[] = []

// Blank strings/comments (keeping newlines and indices) so structural matching
// never trips over delimiter characters inside literals or comments.
function blanked(src: string): string {
  let out = ''
  let i = 0
  const n = src.length
  while (i < n) {
    const c = src[i]
    if (c === '"') {
      if (src.startsWith('"""', i)) {
        const e = src.indexOf('"""', i + 3)
        const end = e < 0 ? n : e + 3
        out += src.slice(i, end).replace(/[^\n]/g, ' ')
        i = end
        continue
      }
      let j = i + 1
      while (j < n && src[j] !== '"' && src[j] !== '\n') { if (src[j] === '\\') j++; j++ }
      if (j < n && src[j] === '"') j++
      out += src.slice(i, j).replace(/[^\n]/g, ' ')
      i = j
      continue
    }
    if (c === '/' && src[i + 1] === '/') {
      const e = src.indexOf('\n', i)
      const end = e < 0 ? n : e
      out += src.slice(i, end).replace(/[^\n]/g, ' ')
      i = end
      continue
    }
    if (c === '/' && src[i + 1] === '*') {
      const e = src.indexOf('*/', i + 2)
      const end = e < 0 ? n : e + 2
      out += src.slice(i, end).replace(/[^\n]/g, ' ')
      i = end
      continue
    }
    out += c
    i++
  }
  return out
}

// Index of the close matching the open char at `from` (-1 when unbalanced).
function matchClose(src: string, from: number, open: string, close: string): number {
  let depth = 0
  for (let i = from; i < src.length; i++) {
    if (src[i] === open) depth++
    else if (src[i] === close) {
      depth--
      if (depth === 0) return i
    }
  }
  return -1
}

interface StructSpan { name: string; start: number; end: number }

function structs(src: string): StructSpan[] {
  const spans: StructSpan[] = []
  const re = /^[ \t]*(?:private\s+)?struct\s+(\w+)/gm
  let m: RegExpExecArray | null
  while ((m = re.exec(src)) !== null) {
    const brace = src.indexOf('{', m.index)
    if (brace < 0) continue
    const end = matchClose(src, brace, '{', '}')
    spans.push({ name: m[1], start: m.index, end: end < 0 ? src.length : end })
  }
  return spans
}

function innermost(spans: StructSpan[], idx: number): string {
  let best: StructSpan | null = null
  for (const s of spans) {
    if (idx >= s.start && idx <= s.end && (!best || s.start > best.start)) best = s
  }
  return best?.name ?? '<top>'
}

const lineOf = (src: string, idx: number) => src.slice(0, idx).split('\n').length

interface Finding { key: string; where: string }

function scanFile(file: string, raw: string): { a: Finding[]; b: Finding[] } {
  const src = blanked(raw)
  const spans = structs(src)
  const a: Finding[] = []
  const b: Finding[] = []
  // Rule A: Button( ... ) { ... } with no `label:`, followed by a width frame.
  const btn = /(?<![A-Za-z0-9_])Button\s*\(/g
  let m: RegExpExecArray | null
  while ((m = btn.exec(src)) !== null) {
    const argsEnd = matchClose(src, m.index + m[0].length - 1, '(', ')')
    if (argsEnd < 0) continue
    const args = src.slice(m.index + m[0].length, argsEnd)
    if (/\blabel\s*:/.test(args)) continue
    let j = argsEnd + 1
    while (j < src.length && /\s/.test(src[j])) j++
    if (src[j] !== '{') continue
    const close = matchClose(src, j, '{', '}')
    if (close < 0) continue
    // Button(action:) { ... } label: { ... } trailing form: has a label, out of scope.
    let k = close + 1
    while (k < src.length && /\s/.test(src[k])) k++
    if (src.startsWith('label:', k)) continue
    const mods: string[] = []
    const rest = src.slice(close + 1).split('\n')
    for (let k = 1; k < rest.length; k++) {
      if (/^\s*$/.test(rest[k])) continue
      if (/^\s*\./.test(rest[k])) mods.push(rest[k])
      else break
    }
    const chain = mods.join('\n')
    const framed = /\.frame\s*\([^)]*\b(maxWidth|minWidth|width)\b/.test(chain)
    if (!framed) continue
    const styled = /\.buttonStyle\s*\(\s*\.bordered/.test(chain) || /EPButtonStyle|EPProminent/.test(chain)
    if (styled) continue
    const rawArgs = raw.slice(m.index + m[0].length, argsEnd)
    const firstArg = rawArgs.trim().split('\n')[0].slice(0, 48)
    const struct = innermost(spans, m.index)
    a.push({ key: `${file} :: ${struct} :: Button(${firstArg})`, where: `${file}:${lineOf(src, m.index)}` })
  }
  // Rule B: .confirmationDialog( sharing a struct with RowActionBar( or a
  // RowAction(..., choices: ...) construction.
  const hasDialog = (s: StructSpan) => src.slice(s.start, s.end).includes('.confirmationDialog(')
  const hasBar = (s: StructSpan) => /RowActionBar\s*\(/.test(src.slice(s.start, s.end))
  const hasChoices = (s: StructSpan) => {
    const body = src.slice(s.start, s.end)
    const re = /RowAction\s*\(/g
    let mm: RegExpExecArray | null
    while ((mm = re.exec(body)) !== null) {
      const end = matchClose(body, mm.index + mm[0].length - 1, '(', ')')
      if (end >= 0 && /choices\s*:/.test(body.slice(mm.index, end))) return true
    }
    return false
  }
  for (const s of spans) {
    if (s.name === '<top>') continue
    if (hasDialog(s) && (hasBar(s) || hasChoices(s))) {
      b.push({ key: `${file} :: ${s.name}`, where: `${file} (struct ${s.name})` })
    }
  }
  return { a, b }
}

function check(rule: string, found: Finding[], known: string[]) {
  const keys = found.map((f) => f.key)
  const fresh = found.filter((f) => !known.includes(f.key))
  const stale = known.filter((k) => !keys.includes(k))
  const lines = [
    ...fresh.map((f) => `NEW ${rule} violation: ${f.key}  [${f.where}]`),
    ...stale.map((k) => `STALE known (matches nothing — remove it with the fix): ${k}`),
  ]
  expect(lines).toEqual([])
}

describe('iOS SwiftUI footguns (build 74, permanent gate)', () => {
  const files = readdirSync(DIR).filter((f) => f.endsWith('.swift'))
  const all = files.flatMap((f) => {
    const r = scanFile(`${DIR}/${f}`, readFileSync(`${DIR}/${f}`, 'utf8'))
    return [...r.a.map((x) => ({ ...x, rule: 'A' })), ...r.b.map((x) => ({ ...x, rule: 'B' }))]
  })

  it('Rule A: no bare Button("..."/expr) { ... } with a width frame and no bordered/EP style', () => {
    check('A', all.filter((x) => x.rule === 'A'), KNOWN_A)
  })

  it('Rule B: no view stacking .confirmationDialog( over a choices-capable RowActionBar', () => {
    check('B', all.filter((x) => x.rule === 'B'), KNOWN_B)
  })

  it('Rule C: a tap recognizer added by hand never takes the first tap away from a text box', () => {
    const found: string[] = []
    const bad: string[] = []
    for (const name of readdirSync(DIR).filter((f) => f.endsWith('.swift'))) {
      const src = readFileSync(`${DIR}/${name}`, 'utf8')
      for (const m of src.matchAll(/let (\w+) = UITapGestureRecognizer\(target: ([\w.]+), action: #selector\((\w+)\./g)) {
        const [, variable, , owner] = m
        found.push(`${name} :: ${owner}`)
        const start = src.search(new RegExp(`class ${owner}\\b`))
        const body = start < 0 ? '' : src.slice(start, src.indexOf('\n}\n', start))
        const attached = src.slice(m.index, src.indexOf('addGestureRecognizer', m.index)).includes(`${variable}.delegate = `)
        const together = /shouldRecognizeSimultaneouslyWith[^{]*\{\s*true\s*\}/.test(body) && body.includes('UIGestureRecognizerDelegate')
        if (!attached || !together) bad.push(`${name} :: ${owner} (delegate ${attached ? 'set' : 'missing'}, together with others ${together ? 'yes' : 'no'})`)
      }
    }
    expect(found.sort()).toEqual(['Components.swift :: DismissTapDelegate', 'Components.swift :: TapRelay'])
    expect(bad).toEqual([])
  })
})
