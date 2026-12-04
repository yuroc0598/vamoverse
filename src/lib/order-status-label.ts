interface OrderStatusLike { side: 'pay' | 'receive'; state: 'due' | 'sent' | 'failed'; held: boolean; label: string }

export function openClaimLabel(status: OrderStatusLike | null | undefined): string | null {
  if (!status || status.side !== 'pay' || status.state !== 'sent' || status.held) return null
  return status.label.trim() ? status.label : null
}
