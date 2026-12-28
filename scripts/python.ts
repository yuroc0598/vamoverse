import { existsSync } from 'node:fs'
import { resolve } from 'node:path'

const OWN = resolve(__dirname, '../backend/.venv/bin/python')

export const PYTHON = process.env.PYTHON || (existsSync(OWN) ? OWN : 'python3')
