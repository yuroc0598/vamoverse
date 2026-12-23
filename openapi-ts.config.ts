import { execFileSync } from 'node:child_process'
import { defineConfig } from '@hey-api/openapi-ts'

const description = execFileSync(process.env.PYTHON ?? 'python3', ['-m', 'app.openapi'], { cwd: 'backend', encoding: 'utf8', maxBuffer: 2 ** 26 })
const daysStayText = JSON.parse(description, (_, value) => {
  if (value?.format === 'date') delete value.format
  return value
})

export default defineConfig({
  input: daysStayText,
  output: { path: 'src/api', entryFile: false },
  plugins: [
    { name: '@hey-api/client-fetch', throwOnError: true, baseUrl: false },
    '@hey-api/typescript',
    { name: '@hey-api/transformers', dates: true },
    { name: '@hey-api/sdk', transformer: true, responseStyle: 'data' },
  ],
})
