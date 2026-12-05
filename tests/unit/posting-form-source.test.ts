import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const form = readFileSync('src/app/(app)/messages/[id]/info/posting/posting-form.tsx', 'utf8')
const page = readFileSync('src/app/(app)/messages/[id]/info/posting/page.tsx', 'utf8')
const settings = readFileSync('src/app/(app)/messages/[id]/info/thread-settings.tsx', 'utf8')

describe('Who can send messages screen', () => {
  it('writes only through the existing setMode command, ignores a repeat tap, ignores the current choice, and stays on the screen', () => {
    expect(form).toContain("await call('messages.setMode', { threadId, mode: next })")
    expect(form.match(/messages\./g)).toHaveLength(1)
    expect(form).toContain('if (pending || next === mode) return')
    expect(form).toContain('setMode(result.mode)')
    expect(form).toContain('toast.success(C.saved)')
    expect(form).toContain('router.refresh()')
    expect(form).not.toMatch(/router\.(push|back|replace)/)
    expect(form).toContain('aria-disabled={pending || undefined}')
  })

  it('opens only for the coach of a group with a known mode, and goes back to Settings', () => {
    expect(page).toContain("if (!group || !actor.providerId || !thread.coach || !thread.mode) notFound()")
    expect(page).toContain('<BackLink href={`/messages/${thread.id}/settings`} label={THREAD_COPY.settings} />')
    expect(page).toContain('<PostingForm threadId={thread.id} mode={thread.mode} />')
  })

  it('leaves Settings with one link row carrying the current value and no inline choices', () => {
    expect(settings).toContain('{group && coach && mode && <li><Link href={`/messages/${threadId}/info/posting`} data-log="chatInfo.posting"')
    expect(settings).toContain("{mode === 'announcement' ? C.modeOnlyMe : C.modeEveryone}<ChevronRight")
    expect(settings).not.toContain('messages.setMode')
    expect(settings).not.toContain('chatInfo.mode.')
  })
})
