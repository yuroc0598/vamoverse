import type { BroadcastRecipient } from '@/lib/chat-actions'
import { ApiError } from '@/lib/api'

export function joinNames(names: string[]): string {
  if (names.length <= 2) return names.join(' and ')
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`
}

export function childrenLine(children: { name: string }[]): string | null {
  if (children.length === 0) return null
  return joinNames(children.map((c) => c.name))
}

export function broadcastBar(selected: BroadcastRecipient[], max: number, firstName: string, word: string): string {
  if (selected.length === 1) return `Message to ${firstName}`
  if (selected.length === max) return `Broadcast to all ${max} ${word}`
  return `Broadcast to ${selected.length} of ${max} ${word}`
}

export function recipientsCount(selected: number, max: number): string {
  return `${selected} of ${max}`
}

export function uniqueRecipients<T extends { userId: string }>(list: T[]): T[] {
  const seen = new Set<string>()
  return list.filter((r) => {
    if (seen.has(r.userId)) return false
    seen.add(r.userId)
    return true
  })
}

export function sendRouteFor(count: number): 'solo' | 'ask' {
  return count === 1 ? 'solo' : 'ask'
}

export function groupContinueError(picked: number): string | null {
  return picked < 2 ? 'Pick at least two people for a group.' : null
}

export function unsentNames(result: { failed: { userId: string; name: string }[]; gone: { userId: string; name: string }[] }): string[] {
  return [...result.failed, ...result.gone].map((p) => p.name)
}

export function sentLine(sent: number, failed: number): string {
  if (failed === 0) return `sent to ${sent}`
  return `sent to ${sent} of ${sent + failed}`
}

export function notSentLine(names: string[]): string | null {
  if (names.length === 0) return null
  return `Not sent: ${joinNames(names)}`
}

export function refusalToast(error: unknown, picked: { userId: string; name: string }[]): string {
  if (error instanceof ApiError && error.reason === 'no_recipients') return notSentLine(picked.map((r) => r.name)) ?? 'Not sent.'
  if (error instanceof ApiError && error.reason === 'broadcast_group_unconnected') {
    const ids = Array.isArray(error.details.userIds) ? error.details.userIds.filter((id): id is string => typeof id === 'string') : []
    const names = ids.map((id) => picked.find((r) => r.userId === id)).filter((r): r is { userId: string; name: string } => r !== undefined).map((r) => firstNameOf(r.name))
    if (names.length > 0) return `Not possible for ${joinNames(names)}: you aren’t connected.`
    return error.message
  }
  return error instanceof Error ? error.message : 'Something went wrong.'
}

export function changedLine(changed: number, total: number, singleName: string | null): string {
  if (changed === 1 && singleName) return `Changed for ${firstNameOf(singleName)}.`
  if (changed === total) return `Changed for all ${total} ${total === 1 ? 'person' : 'people'}.`
  return `Changed for ${changed} of ${total} ${total === 1 ? 'person' : 'people'}.`
}

export function sentToast(sent: number, groupName: string | null): string {
  if (groupName) return `Sent to ${sent} ${sent === 1 ? 'person' : 'people'} in ${groupName}.`
  return `Sent to ${sent} ${sent === 1 ? 'person' : 'people'}.`
}

export function sentPartialToast(ok: number, total: number): string {
  return `Sent to ${ok} of ${total} ${total === 1 ? 'person' : 'people'}. ${total - ok} not sent.`
}

export function firstNameOf(name: string): string {
  return name.split(' ')[0] ?? name
}

export function groupSendCopy(outFirstNames: string[], total: number): { sub: string; possible: boolean } {
  if (outFirstNames.length === 0) return { sub: 'Everyone sees the replies.', possible: true }
  if (outFirstNames.length >= total) {
    return { sub: `A group isn’t possible: you’re not connected with ${total === 2 ? 'either of them' : 'any of them'}.`, possible: false }
  }
  return { sub: `Everyone sees the replies. Not possible for ${joinNames(outFirstNames)}: you aren’t connected.`, possible: true }
}

export function groupNotInLine(outFullNames: string[]): string {
  if (outFullNames.length === 0) return 'Everyone sees the replies.'
  return `Everyone sees the replies. Not in it: ${joinNames(outFullNames)}, because you’re not connected.`
}

export function broadcastLateLine(item: { sent: number; editedAt?: unknown; deleted: boolean; late?: number | null }): string | null {
  const late = item.late ?? 0
  if (late <= 0 || (!item.editedAt && !item.deleted)) return null
  const updated = item.sent - late
  return item.deleted ? `deleted for ${updated} of ${item.sent}` : `edited for ${updated} of ${item.sent}`
}

export function broadcastChatTag(word: string, stale: boolean, deleted: boolean): string {
  if (!stale) return ` · ${word}`
  return deleted ? ` · ${word} · Deleted for the others` : ` · ${word} · Earlier text`
}

export function broadcastEditExplainer(word: string, body: string, staleFirstNames: string[], unreachedFirstNames: string[] = []): string {
  let out = `You sent it from ${word}.`
  if (staleFirstNames.length > 0) {
    const who = joinNames(staleFirstNames)
    out += staleFirstNames.length === 1 ? ` The text is now “${body}”. ${who} has an earlier one.` : ` The text is now “${body}”. ${who} have earlier ones.`
  }
  if (unreachedFirstNames.length > 0) {
    const who = joinNames(unreachedFirstNames)
    out += unreachedFirstNames.length === 1
      ? ` You can’t write to ${who} any more, so that chat keeps the text it has.`
      : ` You can’t write to ${who} any more, so those chats keep the text they have.`
  }
  return out
}

export function broadcastReachCount(deliveries: { userId: string; reachable?: boolean | null }[]): number {
  return deliveries.filter((d) => d.reachable !== false).length
}

export function broadcastEditTitle(heads: number, singleFirstName: string | null, reachHeads: number): string {
  if (heads === 1 && singleFirstName) return `Edit for ${singleFirstName}?`
  return reachHeads === heads ? `Edit for all ${heads} people?` : `Edit for ${reachHeads} of ${heads} people?`
}

export function broadcastUnreached(deliveries: { name: string; state: string; reachable?: boolean | null }[]): string[] {
  return deliveries.filter((d) => d.state === 'sent' && d.reachable === false).map((d) => firstNameOf(d.name))
}

export function broadcastDeleteLine(total: number, singleName: string | null, unreachedFirstNames: string[]): string {
  if (unreachedFirstNames.length === 0) {
    return total === 1 && singleName ? `It’s deleted for ${singleName}.` : `It’s deleted for all ${total} people.`
  }
  const done = total - unreachedFirstNames.length
  const who = joinNames(unreachedFirstNames)
  const keep = unreachedFirstNames.length === 1 ? 'so that chat keeps it.' : 'so those chats keep it.'
  return `It’s deleted for ${done} of ${total} ${total === 1 ? 'person' : 'people'}. You can’t write to ${who} any more, ${keep}`
}

export function splitAudience(recipients: BroadcastRecipient[]): { active: BroadcastRecipient[]; former: BroadcastRecipient[] } {
  return { active: recipients.filter((r) => r.active), former: recipients.filter((r) => !r.active) }
}

export function sendSets(selected: Set<string>, recipients: BroadcastRecipient[]): { excludedUserIds: string[]; includedUserIds: string[] } {
  const excludedUserIds: string[] = []
  const includedUserIds: string[] = []
  for (const r of recipients) {
    if (r.active && !selected.has(r.userId)) excludedUserIds.push(r.userId)
    if (!r.active && selected.has(r.userId)) includedUserIds.push(r.userId)
  }
  return { excludedUserIds, includedUserIds }
}
