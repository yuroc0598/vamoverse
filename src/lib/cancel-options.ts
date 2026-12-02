export const FEE_PCT_OPTIONS = [0, 25, 50, 75, 100].map((v) => ({ value: String(v), label: v === 0 ? 'No fee' : `${v}% of the price` }))
export const CANCEL_WINDOW_OPTIONS = [0, 12, 24, 48, 72].map((v) => ({ value: String(v), label: v === 0 ? 'Any time before start' : `${v} hours before` }))
