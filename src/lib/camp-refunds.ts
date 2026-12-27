import { REFUNDS_COPY } from './format'
import { firstName } from './move-format'

export function signupListSubtitle(count: number, daysText: string | null, kind: 'camp' | 'match'): string {
  const noun = kind === 'camp'
    ? (count === 1 ? REFUNDS_COPY.camper : REFUNDS_COPY.campers)
    : (count === 1 ? REFUNDS_COPY.player : REFUNDS_COPY.players)
  const head = `${count} ${noun}`
  return daysText ? `${head} · ${daysText}` : head
}

export function refundToldText(parentName: string): string {
  return REFUNDS_COPY.told.replace('{name}', firstName(parentName))
}
