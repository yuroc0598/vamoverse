import { readFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'
import { refreshBehind } from '@/lib/client/refresh-behind'

const page = () => {
  const refresh = vi.fn()
  return { refresh, ...refreshBehind(refresh) }
}

describe('the page behind shows what was saved (288, 52)', () => {
  it('is asked for again when the page that saved is left, once, and not while somebody is still on it', () => {
    const { refresh, open, saved, close } = page()
    open()
    saved()
    saved()
    expect(refresh).not.toHaveBeenCalled()
    close()
    expect(refresh).toHaveBeenCalledTimes(1)
  })
  it('is asked for as soon as the answer is in, when somebody went back before it', () => {
    const { refresh, open, saved, close } = page()
    open()
    close()
    expect(refresh).not.toHaveBeenCalled()
    saved()
    expect(refresh).toHaveBeenCalledTimes(1)
  })
  it('stays as it is when nothing was saved', () => {
    const { refresh, open, close } = page()
    open()
    close()
    expect(refresh).not.toHaveBeenCalled()
  })
  it('works when the page starts twice, as in development, and when it is opened again', () => {
    const { refresh, open, saved, close } = page()
    open()
    close()
    open()
    saved()
    expect(refresh).not.toHaveBeenCalled()
    close()
    open()
    close()
    expect(refresh).toHaveBeenCalledTimes(1)
  })
  it.each([
    ['src/app/(app)/settings/coaching/gap/gap-wheels.tsx', 'void controller.choose(next).then(saved)'],
    ['src/app/(app)/me/cancel-rules/cancel-rules-form.tsx', 'if (await save.run({ body: next })) saved()'],
  ])('%s says that it saved', (file, line) => {
    const source = readFileSync(file, 'utf8')
    expect(source).toContain('const saved = useRefreshBehind()')
    expect(source).toContain(line)
  })
})
