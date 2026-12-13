// Person spans for the 6.8 sysline rework (BE1+iOS1 locked contract).
//
// `personSpans: [{ userId, start, length, name }]` ride beside the UNCHANGED
// canonical body on system + update rows (both read surfaces). The client
// rewrites viewer-matching spans to you/your and leaves the rest; old
// clients ignore the key and render canonical.
//
// Offsets are UTF-16 code units (String.indexOf/length native). Fail-closed:
// a name shared by two candidates, or any ambiguous match, is omitted and
// the client renders canonical.
export type PersonSpan = { userId: string; start: number; length: number; name: string }

export type SpanPerson = { userId: string; name: string }

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const first = (name: string) => name.trim().split(/\s+/)[0] ?? ''

export function personSpans(
  body: string,
  people: SpanPerson[],
  viewer: SpanPerson,
  pronouns?: { word: string; userId: string; name: string }[],
): PersonSpan[] {
  const spans: PersonSpan[] = []
  const push = (userId: string, name: string, start: number, length: number) => {
    spans.push({ userId, start, length, name })
  }
  // Named mentions: span every occurrence unless two candidates share the
  // first name (ambiguous → omit; the client renders canonical).
  const byName = new Map<string, SpanPerson[]>()
  for (const p of people) {
    const f = first(p.name)
    if (!f) continue
    byName.set(f, [...(byName.get(f) ?? []), p])
  }
  for (const [f, list] of byName) {
    const owners = [...new Map(list.map((p) => [p.userId, p] as const)).values()]
    if (owners.length !== 1) continue
    // Word boundaries that stay correct after astral-plane chars (emoji):
    // \b fails there because \w is ASCII-only.
    for (const m of body.matchAll(new RegExp(`(?<!\\w)${esc(f)}(?!\\w)`, 'g'))) {
      if (m.index !== undefined) push(owners[0].userId, f, m.index, f.length)
    }
  }
  // Second-person words always mean the viewer in our templates.
  const viewerFirst = first(viewer.name)
  for (const m of body.matchAll(/\b[Yy]ou\b|\byour\b/g)) {
    if (m.index !== undefined) push(viewer.userId, viewerFirst, m.index, m[0].length)
  }
  // Template-fixed coreference (caller guarantees the word means that
  // person, e.g. 'they' in the payment_sent coach line means the family).
  for (const pr of pronouns ?? []) {
    for (const m of body.matchAll(new RegExp(`(?<!\\w)${esc(pr.word)}(?!\\w)`, 'g'))) {
      if (m.index !== undefined) push(pr.userId, pr.name, m.index, pr.word.length)
    }
  }
  spans.sort((a, b) => a.start - b.start)
  return spans
}
