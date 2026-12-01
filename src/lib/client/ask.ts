"use client"
import { CONFIRM_COPY } from '@/lib/format'
import { choose } from './choose'

export async function ask(text: string, confirmLabel: string = CONFIRM_COPY.confirm): Promise<boolean> {
  return (await choose(text, { yes: confirmLabel, no: CONFIRM_COPY.back }, ['yes', 'no'])) === 'yes'
}
