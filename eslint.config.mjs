import { defineConfig, globalIgnores } from 'eslint/config'
import nextVitals from 'eslint-config-next/core-web-vitals'
import nextTypescript from 'eslint-config-next/typescript'

export default defineConfig([
  ...nextVitals,
  ...nextTypescript,
  {
    rules: {
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_', ignoreRestSiblings: true }],
      'react-hooks/set-state-in-effect': 'off',
    },
  },
  {
    files: ['src/**/*.{ts,tsx}'],
    ignores: ['src/server/**', 'src/app/api/**', 'src/app/.well-known/**'],
    rules: {
      'no-restricted-imports': ['error', { patterns: [{ group: ['@/server/*', '**/server/*'], message: 'The website asks the Python server: use @/web/ask or @/lib/client/actions.' }] }],
    },
  },
  globalIgnores([
    '.next/**',
    '.next-e2e/**',
    'e2e-results/**',
    'out/**',
    'mocks/**',
    'coverage/**',
    'ios-native/build/**',
    'ios-native/**/.build/**',
    'node_modules/**',
    'backend/.venv/**',
    'next-env.d.ts',
    'src/api/**',
  ]),
])
