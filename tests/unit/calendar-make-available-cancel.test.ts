import { describe, expect, it } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { draftForSlot } from '@/lib/calendar-grid/form'
import { dayFrame } from '@/lib/calendar-grid/frame'
import { CALENDAR_DRAFT_COPY } from '@/lib/calendar-grid/copy'
import { EditorSheet, type EditorProps } from '@/components/calendar-grid/availability-sheet'
import { EpButton } from '@/components/emerald/controls'

const DAY = '2030-06-12'
const frame = dayFrame(DAY, 'America/Los_Angeles')
const make = draftForSlot(frame, 9 * 60, 60)
const courts = [{ id: 'c1', name: 'Ace' }]
const base: EditorProps = { draft: make, frame, dateText: 'Wed, Jun 12', courts, shownCourt: 'c1', issue: null, banner: null, saveDisabled: false, busy: false, onDraft: () => {}, onSubmit: () => {}, onClose: () => {} }
const html = (over: Partial<EditorProps> = {}) => renderToStaticMarkup(createElement(EditorSheet, { ...base, ...over }))
const cancelButtons = (m: string) => [...m.matchAll(/<button type="button"[^>]*>Cancel<\/button>/g)].map((x) => x[0])

describe('Make available has a labelled noncommitting Cancel', () => {
  it('the copy is Cancel', () => {
    expect(CALENDAR_DRAFT_COPY.cancel).toBe('Cancel')
  })

  it('renders exactly one Cancel button of type button after Save, only for a new availability', () => {
    const m = html()
    expect(m).toContain('>Make available<')
    expect(cancelButtons(m)).toHaveLength(1)
    expect(m.indexOf('>Cancel<')).toBeGreaterThan(m.indexOf('>Save Wed, Jun 12 only<'))
    expect(m.indexOf('>Cancel<')).toBeGreaterThan(m.indexOf('type="submit"'))
    expect(m.match(/type="submit"/g)).toHaveLength(1)
  })

  it('the Cancel is not a submit, so it cannot commit or validate', () => {
    const m = html()
    expect(cancelButtons(m)[0]).not.toContain('type="submit"')
    expect(m.match(/<button type="submit"/g)).toHaveLength(1)
    expect(m.indexOf('<button type="button"')).toBeGreaterThan(-1)
  })

  it('the Edit time editor is unchanged and has no Cancel', () => {
    const edit = { ...make, mode: 'edit' as const }
    const m = html({ draft: edit })
    expect(m).toContain('>Edit time<')
    expect(m).not.toContain('>Cancel<')
  })

  it('keeps Save disabled and busy behavior and the sheet title, and shows Cancel in every state of a new availability', () => {
    expect(html({ saveDisabled: true })).toMatch(/<button type="submit"[^>]*disabled=""/)
    expect(html({ busy: true })).toMatch(/<button type="submit"[^>]*aria-disabled="true"/)
    for (const over of [{ saveDisabled: true }, { busy: true }, { issue: { field: 'end', text: 'Pick an end time after the start.' } as never }, { banner: 'The day changed.' }, { courts: [], shownCourt: null }]) {
      expect(cancelButtons(html(over as Partial<EditorProps>))).toHaveLength(1)
    }
  })

  it('leaves the backdrop and the dialog semantics to the shared Sheet', () => {
    const m = html()
    expect(m).toContain('role="dialog"')
    expect(m).toContain('aria-modal="true"')
  })
  it('the Cancel is wired to the sheet close handler and to nothing else: no submit, no draft change, no save', () => {
    type Node = { type?: unknown; props?: Record<string, unknown> }
    const find = (node: unknown, match: (el: Node) => boolean, out: Node[] = []): Node[] => {
      if (Array.isArray(node)) node.forEach((n) => find(n, match, out))
      else if (node && typeof node === 'object' && 'props' in (node as object)) {
        const el = node as Node
        if (match(el)) out.push(el)
        Object.values(el.props ?? {}).forEach((v) => { if (v && typeof v === 'object') find(v, match, out) })
      }
      return out
    }
    const calls: string[] = []
    const onClose = () => { calls.push('close') }
    const capture = (props: EditorProps): unknown => {
      let captured: unknown = null
      const Probe = () => { captured = EditorSheet(props); return null }
      renderToStaticMarkup(createElement(Probe))
      return captured
    }
    const tree = capture({ ...base, onClose, onSubmit: () => { calls.push('submit') }, onDraft: () => { calls.push('draft') } })
    const buttons = find(tree, (el) => (el.type === 'button' || el.type === EpButton) && el.props?.children === 'Cancel')
    expect(buttons).toHaveLength(1)
    expect(buttons[0].props?.type).toBe('button')
    expect(buttons[0].props?.onClick).toBe(onClose)
    ;(buttons[0].props?.onClick as () => void)()
    expect(calls).toEqual(['close'])
    const submits = find(tree, (el) => (el.type === 'button' || el.type === EpButton) && el.props?.type === 'submit')
    expect(submits).toHaveLength(1)
    expect(submits[0].props?.onClick).toBeUndefined()
    const edit = capture({ ...base, draft: { ...make, mode: 'edit' as const } })
    expect(find(edit, (el) => (el.type === 'button' || el.type === EpButton) && el.props?.children === 'Cancel')).toHaveLength(0)
  })
})
