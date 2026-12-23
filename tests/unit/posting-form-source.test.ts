import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const form = readFileSync('src/app/(app)/messages/[id]/info/posting/posting-form.tsx', 'utf8')
const page = readFileSync('src/app/(app)/messages/[id]/info/posting/page.tsx', 'utf8')
const settings = readFileSync('src/app/(app)/messages/[id]/info/thread-settings.tsx', 'utf8')

describe('Who can send messages screen', () => {
  it('writes only through the existing setMode command with the Web session binding, starts one write synchronously, and ignores a repeat tap, a locked screen or the current choice', () => {
    expect(form).toContain("await send(setThreadMode, { path: { threadId }, body: { mode: next }, headers: { 'X-Page-Session': chatBoundary } })")
    expect(form).toContain("'X-Page-Session': chatBoundary")
    expect(form.match(/setThreadMode/g)).toHaveLength(2)
    expect(form).toContain('const flight = useRef(new SingleFlight())')
    expect(form).toContain('if (denied || mode === null || locked || next === mode || !flight.current.begin()) return')
    expect(form).toContain('flight.current.end()')
    expect(form).toContain('aria-disabled={locked || undefined}')
    expect(form).not.toMatch(/router\.(push|back|replace)/)
  })

  it('shows the verified result only for the render it was verified against, then the next server read, and locks until then', () => {
    expect(form).toContain('const mode = shownMode(served, held, stamp)')
    expect(form).toContain('const locked = postingLocked(pending, held, stamp)')
    expect(form).toContain('const rendered = stamp')
    expect(form).toContain('setHeld({ mode: result.mode, stamp: rendered })')
    expect(form).toContain('if (isGroupMode(result.mode)) {')
    expect(form).not.toContain('useState<GroupMode | null>')
    expect(form).not.toMatch(/setMode\(/)
    expect(form).toContain('if (mode === null || denied) return null')
  })

  it('drops a completion, toast or state change after leaving the screen, replacing the thread or changing the Web session', () => {
    expect(form.match(/if \(!mayComplete\(started, scope\.current\)\) return/g)).toHaveLength(2)
    expect(form).toContain('const started = { threadId, boundary: chatBoundary, epoch: scope.current.epoch }')
    expect(form).toContain('if (mayComplete(started, scope.current)) setPending(false)')
    expect(form).toContain('const live = scope.current\n    live.mounted = true\n    return () => { live.mounted = false }')
    expect(form).toContain('live.threadId = threadId\n    live.boundary = chatBoundary\n    live.epoch += 1\n    setDenied(false)\n    setHeld(null)\n  }, [threadId, chatBoundary])')
  })

  it('fails closed on a denial or a changed session without replaying the write', () => {
    expect(form).toContain('if (isDenial(error)) {\n        setDenied(true)\n        router.refresh()\n        return\n      }')
    expect(form.match(/send\(/g)).toHaveLength(1)
  })

  it('opens only for the coach of a group with a known mode, and goes back to Settings', () => {
    expect(page).toContain("if (!group || !actor.providerId || !thread.coach || !isGroupMode(thread.mode)) notFound()")
    expect(page).toContain('back={<EpBack href={`/messages/${thread.id}/settings`} prefetch={false} label={THREAD_COPY.settings} />}')
    expect(page).toContain('<EmeraldPage title={C.mode}')
    expect((page.match(/<EpBack /g) ?? []).length).toBe(1)
    expect(page).toContain("const chatBoundary = auth?.kind === 'web' ? chatBoundaryOf(auth.authSessionKey) : null")
    expect(page).toContain('<PostingForm key={`${thread.id}:${chatBoundary ?? \'\'}`} threadId={thread.id} mode={thread.mode} chatBoundary={chatBoundary} stamp={randomUUID()} />')
  })

  it('leaves Settings with one link row carrying the current value and no inline choices', () => {
    expect(settings).toContain('{!details && group && coach && isGroupMode(mode) && <li className={item}><Link href={`/messages/${threadId}/info/posting`} prefetch={false} data-log="chatInfo.posting"')
    expect(settings).toContain("{mode === 'announcement' ? C.modeOnlyMe : C.modeEveryone}</span><ChevronRight")
    expect(settings).not.toContain('messages.setMode')
    expect(settings).not.toContain('chatInfo.mode.')
  })
})
