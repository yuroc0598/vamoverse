export const GOT_IT_COPY = {
  markReceived: 'Mark received',
  marking: 'Marking…',
  body: 'Only confirm money you already have. This moves it to Completed.',
  received: 'You marked it received.',
} as const

export function gotItFallbackTitle(told: { amountText: string; person: string; methodLabel?: string | null; title: string }): string {
  const by = told.methodLabel ? ` by ${told.methodLabel}` : ''
  if (told.title.startsWith('Refund for')) return `Received ${told.amountText} from ${told.person}${by} ${told.title}?`
  return `Received ${told.amountText} from ${told.person}${by} for ${told.title}?`
}
