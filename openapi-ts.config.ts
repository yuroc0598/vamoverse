import { defineConfig } from '@hey-api/openapi-ts'
import { description } from './scripts/api-description'

export default defineConfig({
  input: { ...description },
  output: { path: 'src/api', entryFile: false },
  plugins: [
    { name: '@hey-api/client-fetch', throwOnError: true, baseUrl: false },
    '@hey-api/typescript',
    { name: '@hey-api/transformers', dates: true },
    { name: '@hey-api/sdk', transformer: true, responseStyle: 'data' },
  ],
})
