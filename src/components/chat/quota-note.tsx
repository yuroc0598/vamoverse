import { quotaCounterText, quotaLimitText } from '@/lib/chat-quota'

export function QuotaNote({ messagesLeft, peerFirst }: { messagesLeft: number | null; peerFirst: string }) {
  if (messagesLeft === null) return null
  if (messagesLeft <= 0) return <p className="text-center text-sm text-emerald-pearl-readable">{quotaLimitText(peerFirst)}</p>
  return <p className="text-center text-sm text-emerald-pearl-readable">{quotaCounterText(messagesLeft)}</p>
}
