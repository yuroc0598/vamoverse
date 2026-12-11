import { describe, expect, it } from 'vitest'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { CHAT_UPDATE_KINDS } from '@/lib/format'

// Every chat-update kind must have a production caller: a non-test src file
// (outside the copy definition itself) that both references the kind string
// and posts through postUpdate/postSystemMessage/postGroup* (readers like
// thread-events.ts and unrelated `kind: 'invite'` card types don't count).
// ALLOWED_PENDING documents kinds the CTO accepted as caller-less until their
// producing flow lands (camp_day_plan: events.postDayPlan, upsert key
// camp_day_plan:{dayId}).
const ALLOWED_PENDING = ['camp_day_plan']
const POST = /post(Update|SystemMessage|Joined|Group\w*)\(/
const posts = (kind: string, t: string) =>
  (t.includes(`kind: '${kind}'`) || t.includes(`kind: "${kind}"`)) && POST.test(t)
const ROOT = join(__dirname, '..', '..', 'src')
const DEFINITION = join('lib', 'format.ts')

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name)
    if (statSync(full).isDirectory()) walk(full, out)
    else if (name.endsWith('.ts')) out.push(full)
  }
  return out
}

const files = walk(ROOT).filter(
  (f) => !f.endsWith('.test.ts') && !f.endsWith('.test.tsx') && !f.endsWith(join(ROOT, DEFINITION)),
)
const textOf = new Map<string, string>()
const text = (f: string) => {
  let t = textOf.get(f)
  if (t === undefined) { t = readFileSync(f, 'utf8'); textOf.set(f, t) }
  return t
}

describe('every CHAT_UPDATE_COPY kind has a production caller', () => {
  for (const kind of CHAT_UPDATE_KINDS) {
    if ((ALLOWED_PENDING as string[]).includes(kind)) continue
    it(`${kind} is referenced outside the copy definition`, () => {
      const hit = files.filter((f) => posts(kind, text(f)))
      expect(hit.map((f) => f.slice(ROOT.length + 1)), `${kind} has no production caller`).not.toEqual([])
    })
  }
})
