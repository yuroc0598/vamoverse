import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'

const ROOT = resolve(__dirname, '..')

const EXPECTED = new Set([
  "Earlier",
  "Paid hitting",
  "Later",
  "Saved as a draft; publish it when it’s ready.",
  "Search students",
  "Back to the event",
  "Payment received. Confirming… refresh in a moment.",
  "On iPhones with the Vamoverse app, after you allow notifications.",
  "Switch any time. On both plans, players pay the card processing fee.",
  "You’re on Pro. No more per-payment platform fees.",
  "Manage or cancel Pro",
  "Switch to Pro",
  "Payment received. Confirming your spot… refresh in a moment.",
  "Change seeds by hand",
  "Save seeds",
  "Seeds saved",
  "Draw · Vamoverse",
  "Sign in to sign up",
  "Payment was cancelled. Your spot is held for a few minutes; book again to finish.",
  "Your level · Vamoverse",
  "Continue with Apple",
  "Sign in · Vamoverse",
  "That sign-in link expired. Request a new one.",
  "Welcome · Vamoverse",
  "Verify your mobile · Vamoverse",
  "Promise",
  "Vamoverse home",
  "Later weeks ↓",
  "{`Co-hosts help run sign-ups and the ${EVENT_NOUNS[e.kind]} days; money and changes stay with the organizer.`}",
  "Tournaments",
  "Coming up",
  "Group lesson",
  "Hitting session",
  "Private lesson",
  "Semi-private lesson",
  "Switch any time. On both plans, players pay the card fee.",
  "You’re one of their students",
  "See the draw",
])

function files(dir: string, keep: (path: string) => boolean): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    return statSync(path).isDirectory() ? files(path, keep) : keep(path) ? [path] : []
  })
}

const swift = [join(ROOT, 'ios-native/Vamoverse'), join(ROOT, 'ios-native/VamoKit/Sources/VamoKit')]
  .flatMap((dir) => files(dir, (p) => p.endsWith('.swift')))
  .map((p) => readFileSync(p, 'utf8'))
  .join('\n')

const SKIP = [/\/admin\//, /\/components\/ui\//, /layout\.tsx$/, /\/dev\/simulate\//, /\/privacy\//, /\/terms\//, /src\/app\/page\.tsx$/, /error\.tsx$/]
const web = [...files(join(ROOT, 'src/app'), (p) => p.endsWith('.tsx')), ...files(join(ROOT, 'src/components'), (p) => p.endsWith('.tsx'))]
  .filter((p) => !SKIP.some((re) => re.test(p)))

let total = 0
let expected = 0
for (const file of web.sort()) {
  const source = readFileSync(file, 'utf8')
  const texts = new Set<string>()
  for (const m of source.matchAll(/>\s*([A-Z][^<>{}\n]{3,}?)\s*</g)) texts.add(m[1].trim())
  for (const m of source.matchAll(/(?:label|title|description|placeholder|hint|success)=["']([^"']{4,})["']/g)) texts.add(m[1].trim())
  for (const m of source.matchAll(/(?:success|label|title):\s*'([A-Z][^']{3,})'/g)) texts.add(m[1].trim())
  const absent = [...texts].filter((t) => !swift.includes(t))
  expected += absent.filter((t) => EXPECTED.has(t)).length
  const missing = absent.filter((t) => !EXPECTED.has(t)).sort()
  if (missing.length) {
    total += missing.length
    console.log(`${relative(ROOT, file)}\n  ${missing.map((t) => `“${t}”`).join('\n  ')}`)
  }
}
console.log(total ? `\n${total} web strings not in the app (and ${expected} known differences).` : `Every web string checked appears in the app (${expected} known differences).`)
if (total) process.exitCode = 1
