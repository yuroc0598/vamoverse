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

export const MEMBER_TOKEN = '@member'

export interface MentionSpan { ref: string; start: number; end: number }

const JOINS_BACK = /^[\p{M}\u200c\u200d\ufe0e\ufe0f\u{1F3FB}-\u{1F3FF}\u{E0020}-\u{E007F}\udc00-\udfff]/u
const JOINS_FORWARD = /[\u0600-\u0605\u06dd\u070f\u0890\u0891\u08e2\u0d4e\u200d\ud800-\udbff]$|[\u{110bd}\u{110cd}\u{111c2}\u{111c3}\u{1193f}\u{11941}\u{11a3a}\u{11a84}-\u{11a89}\u{11d46}\u{11f02}]$/u

const onBoundaries = (body: string, spans: readonly MentionSpan[]): boolean =>
  spans.every((s) => !JOINS_BACK.test(body.slice(s.end)) && !JOINS_FORWARD.test(body.slice(Math.max(0, s.start - 2), s.start)))

export function mentionPayload(text: string, bindings: readonly Binding[]) {
  let body = ''
  let at = 0
  let exact = true
  const placed: MentionSpan[] = []
  for (const b of [...bindings].sort((x, y) => x.start - y.start)) {
    if (b.start < at || b.end <= b.start || b.end > text.length) { exact = false; continue }
    body += text.slice(at, b.start)
    placed.push({ ref: b.ref, start: body.length, end: body.length + MEMBER_TOKEN.length })
    body += MEMBER_TOKEN
    at = b.end
  }
  body += text.slice(at)
  const lead = body.length - body.trimStart().length
  const trimmed = body.trim()
  const spans = placed.map((s) => ({ ref: s.ref, start: s.start - lead, end: s.end - lead }))
  const mentions = [...new Set(placed.map((s) => s.ref))]
  const safe = exact && spans.every((s) => s.start >= 0 && s.end <= trimmed.length && trimmed.slice(s.start, s.end) === MEMBER_TOKEN) && onBoundaries(trimmed, spans)
  return {
    body: trimmed,
    ...(mentions.length ? { mentions, ...(safe ? { mentionSpans: spans } : {}) } : {}),
  }
}

export interface MentionSegment { text: string; mention: boolean }

const LABEL_MAX = 120
const SPANS_MAX = 500
const unsafeLabel = /[\u0000-\u001f\u007f-\u009f\u200e\u200f\u202a-\u202e\u2066-\u2069]/

export const projectedSpans = (source: unknown): unknown =>
  source && typeof source === 'object' && 'mentionSpans' in source ? (source as { mentionSpans?: unknown }).mentionSpans : undefined

export function mentionSegments(body: string, spans: unknown): MentionSegment[] {
  const neutral = [{ text: body, mention: false }]
  if (!Array.isArray(spans) || !spans.length || spans.length > SPANS_MAX) return neutral
  const valid: { start: number; end: number; label: string }[] = []
  for (const raw of spans as unknown[]) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue
    const { start, end, label } = raw as Record<string, unknown>
    if (typeof start !== 'number' || typeof end !== 'number' || !Number.isSafeInteger(start) || !Number.isSafeInteger(end)) continue
    if (start < 0 || end <= start || end > body.length || body.slice(start, end) !== MEMBER_TOKEN) continue
    if (typeof label !== 'string' || !label || label !== label.trim() || label.length > LABEL_MAX || unsafeLabel.test(label)) continue
    valid.push({ start, end, label })
  }
  if (!valid.length) return neutral
  valid.sort((a, b) => a.start - b.start)
  if (valid.some((span, i) => i > 0 && span.start < valid[i - 1].end)) return neutral
  const out: MentionSegment[] = []
  let at = 0
  for (const span of valid) {
    if (span.start > at) out.push({ text: body.slice(at, span.start), mention: false })
    out.push({ text: `@${span.label}`, mention: true })
    at = span.end
  }
  if (at < body.length) out.push({ text: body.slice(at), mention: false })
  return out
}
