import { firstName } from './move-format'

export const REMIND_COPY = {
  body: 'They get one reminder for this payment.',
  send: 'Send',
  sending: 'Sending…',
  reminded: 'You reminded {name}.',
} as const

export function remindDoneText(person: string): string {
  return REMIND_COPY.reminded.replace('{name}', firstName(person))
}
