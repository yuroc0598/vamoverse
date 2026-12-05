import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const form = readFileSync('src/app/(app)/messages/[id]/info/posting/posting-form.tsx', 'utf8')
const page = readFileSync('src/app/(app)/messages/[id]/info/posting/page.tsx', 'utf8')
const settings = readFileSync('src/app/(app)/messages/[id]/info/thread-settings.tsx', 'utf8')

describe('Who can send messages screen', () => {
  it('writes only through the existing setMode command, starts one write synchronously, and ignores a repeat tap or the current choice', () => {
    expect(form).toContain("await call('messages.setMode', { threadId, mode: next })")
    expect(form.match(/messages\./g)).toHaveLength(1)
    expect(form).toContain('const flight = useRef(new SingleFlight())')
    expect(form).toContain('if (denied || mode === null || next === mode || !flight.current.begin()) return')
    expect(form).toContain('flight.current.end()')
    expect(form).toContain('aria-disabled={pending || undefined}')
    expect(form).not.toMatch(/router\.(push|back|replace)/)
  })

  it('reconciles the checkmark from the fresh server value after a refresh and ignores a malformed one', () => {
    expect(form).toContain('useEffect(() => {\n    setMode(isGroupMode(served) ? served : null)\n  }, [served])')
    expect(form).toContain('if (isGroupMode(result.mode)) {\n        setMode(result.mode)\n        toast.success(C.saved)\n      }\n      router.refresh()')
    expect(form).toContain('if (mode === null || denied) return null')
  })

  it('drops a completion, toast or state change that arrives after leaving the screen or replacing the thread', () => {
    expect(form.match(/if \(!mayComplete\(started, scope\.current\)\) return/g)).toHaveLength(2)
    expect(form).toContain('if (mayComplete(started, scope.current)) setPending(false)')
    expect(form).toContain('const live = scope.current\n    live.mounted = true\n    return () => { live.mounted = false }')
    expect(form).toContain('scope.current.threadId = threadId\n    scope.current.epoch += 1')
  })

  it('fails closed on a denial without replaying the write', () => {
    expect(form).toContain('if (isDenial(error)) {\n        setDenied(true)\n        router.refresh()\n        return\n      }')
    expect(form.match(/call\(/g)).toHaveLength(1)
  })

  it('opens only for the coach of a group with a known mode, and goes back to Settings', () => {
    expect(page).toContain("if (!group || !actor.providerId || !thread.coach || !isGroupMode(thread.mode)) notFound()")
    expect(page).toContain('<BackLink href={`/messages/${thread.id}/settings`} label={THREAD_COPY.settings} />')
    expect(page).toContain('<PostingForm threadId={thread.id} mode={thread.mode} />')
  })

  it('leaves Settings with one link row carrying the current value and no inline choices', () => {
    expect(settings).toContain('{group && coach && isGroupMode(mode) && <li><Link href={`/messages/${threadId}/info/posting`} data-log="chatInfo.posting"')
    expect(settings).toContain("{mode === 'announcement' ? C.modeOnlyMe : C.modeEveryone}<ChevronRight")
    expect(settings).not.toContain('messages.setMode')
    expect(settings).not.toContain('chatInfo.mode.')
  })
})
