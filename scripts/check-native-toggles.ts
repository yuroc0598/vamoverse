import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'

const ROOT = resolve(__dirname, '..')

function files(dir: string, match: (p: string) => boolean): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name)
    if (statSync(p).isDirectory()) return files(p, match)
    return match(p) ? [p] : []
  })
}

let bad = 0
for (const file of files(join(ROOT, 'ios-native/Vamoverse'), (p) => p.endsWith('.swift')).sort()) {
  const rel = relative(ROOT, file)
  const lines = readFileSync(file, 'utf8').split('\n')
  lines.forEach((line, i) => {
    if (!/(^|[^\w.])Toggle\(/.test(line)) return
    if (/ToggleStyle/.test(line)) return
    const window = lines.slice(i, i + 10).join('\n')
    if (rel.endsWith('EventSignup.swift') && lines.slice(i, i + 4).join('\n').includes('signup.agree')) return
    if (!window.includes('.toggleStyle(')) {
      bad += 1
      console.log(`${rel}:${i + 1}\n  ${line.trim()}`)
    }
  })
}
console.log(bad ? `\n${bad} plain Toggle(s) without .toggleStyle(` : `Every Toggle in the app carries .toggleStyle (EventSignup waiver excepted).`)
if (bad) process.exitCode = 1
