import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const summary = readFileSync('ios-native/Vamoverse/TodoThreadScreen.swift', 'utf8')
const web = readFileSync('src/components/todo/todo-thread.tsx', 'utf8')
const webActions = readFileSync('src/components/todo/todo-actions.tsx', 'utf8')

describe('To-do cards match the final mock card, both clients (Build 87 #2)', () => {
  it('renders individual rounded bordered white cards about 13 apart', () => {
    expect(summary).toContain('.todoCard()')
    expect(summary).toContain('.background(EP.white, in: RoundedRectangle(cornerRadius: EmeraldPearl.Geometry.cardRadius, style: .continuous))')
    expect(summary).toContain('.strokeBorder(EP.hairline, lineWidth: 1)')
    expect(summary).toContain('VStack(alignment: .leading, spacing: 13)')
    expect(web).toContain('rounded-[15px] border border-emerald-pearl-jade-mint/30 bg-emerald-pearl-pure-white')
    expect(web).toContain('grid list-none gap-[13px]')
  })

  it('derives a colored chip from item.kind with join_request kept and no server labels', () => {
    expect(web).toContain("join_request: 'Booking'")
    expect(web).toContain('<span data-todo-kind={item.kind} className="text-emerald-pearl-emerald-green">{todoKindLabel(item.kind)}</span>')
    const py = ['coach_cards', 'card_parts', 'todo_thread', 'todo_list', 'todo_completion'].map((n) => readFileSync(`backend/app/domains/todo/service/${n}.py`, 'utf8')).join('\n')
    expect(py).toContain('"kind"')
    expect(py).not.toContain('kindLabel')
  })

  it('keeps a separate timestamp with task and a single context line', () => {
    expect(summary).toContain('Text(item.secondLine)')
    expect(summary).not.toContain('Text("·")')
    expect(web).toContain('<time dateTime={item.at.toISOString()} className="ml-auto whitespace-nowrap">')
  })

  it('centers readable actions at min 44pt', () => {
    expect(summary).toContain('.frame(maxWidth: .infinity, alignment: .leading)')
    expect(summary).toContain('.frame(minHeight: 44)')
    expect(webActions).toContain('flex flex-wrap justify-center gap-2')
  })
})
