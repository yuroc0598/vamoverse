export function capacityNoticeOf(spotsLeft: number): string {
  if (spotsLeft <= 0) return 'The last spot was just taken. Nothing was booked or charged.'
  if (spotsLeft === 1) return 'Only 1 spot is left. Nothing was booked or charged.'
  return `Only ${spotsLeft} spots are left. Nothing was booked or charged.`
}
