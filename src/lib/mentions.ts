export interface Mentionable { ref: string; label: string; photoUrl: string | null }

export interface Binding { ref: string; start: number; end: number }

export interface ActiveMention { start: number; end: number; query: string }

export interface DraftEdit { text: string; start: number; end: number; kind: string }

export const MENTION_MAX = 20
export const tokenOf = (label: string): string => label.trim().replace(/\s+/g, '.')

export function activeMention(text: string, caret: number | null, bindings: readonly Binding[] = []): ActiveMention | null {
  if (caret === null || caret < 0 || caret > text.length) return null
  const before = text.slice(0, caret)
  const found = /(^|\s)@([^\s@]*)$/.exec(before)
  if (!found) return null
  const start = before.length - found[2].length - 1
  const end = caret + (/^[^\s@]*/.exec(text.slice(caret))?.[0].length ?? 0)
  if (bindings.some((b) => b.start < end && b.end > start)) return null
  return { start, end, query: found[2] }
}

const words = (value: string): string[] => value.toLowerCase().split(/[\s.]+/).filter(Boolean)

export function matchMembers(list: readonly Mentionable[], query: string): Mentionable[] {
  const wanted = words(query)
  if (!wanted.length) return [...list]
  return list.filter((m) => {
    const have = words(m.label)
    return wanted.every((w) => have.some((h) => h.startsWith(w)))
  })
}

export function insertMention(text: string, active: ActiveMention, member: Mentionable, bindings: readonly Binding[]) {
  const token = `@${tokenOf(member.label)}`
  const after = text.slice(active.end)
  const space = /^\s/.test(after) ? '' : ' '
  const result = text.slice(0, active.start) + token + space + after
  const binding = { ref: member.ref, start: active.start, end: active.start + token.length }
  const shifted = editBindings(bindings, { text, start: active.start, end: active.end, kind: 'insertText' }, result) ?? []
  return { text: result, caret: binding.end + 1, bindings: [...shifted, binding].sort((a, b) => a.start - b.start) }
}

export function editBindings(bindings: readonly Binding[], edit: DraftEdit | null, next: string): Binding[] | null {
  if (!edit || edit.start < 0 || edit.end < edit.start || edit.end > edit.text.length) return null
  let { start, end } = edit
  const delta = next.length - edit.text.length
  if (start === end && delta < 0) {
    if (edit.kind === 'deleteContentBackward') start += delta
    else if (edit.kind === 'deleteContentForward') end -= delta
    else return null
  }
  if (!/^(insert(Text|FromPaste|CompositionText|LineBreak|Paragraph|ReplacementText)|delete(ContentBackward|ContentForward|ByCut|Content))$/.test(edit.kind)
    || start < 0 || end > edit.text.length || delta + end - start < 0
    || next.slice(0, start) !== edit.text.slice(0, start) || next.slice(end + delta) !== edit.text.slice(end)) return null
  return bindings.flatMap((b) => {
    if (b.end <= start) return [b]
    if (b.start >= end) return [{ ...b, start: b.start + delta, end: b.end + delta }]
    return []
  })
}

export function mentionPayload(text: string, bindings: readonly Binding[]) {
  const mentions = [...new Set(bindings.map((b) => b.ref))]
  let body = text
  for (const { start, end } of [...bindings].reverse()) {
    body = `${body.slice(0, start)}@member${body.slice(end)}`
  }
  return { body: body.trim(), ...(mentions.length ? { mentions } : {}) }
}
