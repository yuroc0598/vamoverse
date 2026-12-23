import { execFileSync } from 'node:child_process'

interface Described { paths: Record<string, Record<string, { parameters?: { name: string }[] }>> }

const answered = execFileSync(process.env.PYTHON ?? 'python3', ['-m', 'app.openapi'], { cwd: 'backend', encoding: 'utf8', maxBuffer: 2 ** 26 })

export const description = JSON.parse(answered, (_, value) => {
  if (value?.format === 'date') delete value.format
  return value
}) as Described
