import { describe, expect, it } from 'vitest'
import { groupTodoItems, type TodoGroupItem } from '@/lib/todo-groups'

const item = (over: Partial<TodoGroupItem> & { id: string }): TodoGroupItem => ({
  state: 'open',
  kind: 'offer',
  ...over,
})

describe('to do groups (303)', () => {
  it('orders reply, pay, confirm, tasks', () => {
    const groups = groupTodoItems([
      item({ id: 't', group: 'tasks' }),
      item({ id: 'p', group: 'pay' }),
      item({ id: 'r', group: 'reply' }),
      item({ id: 'c', group: 'confirm' }),
    ])
    expect(groups.map((g) => g.key)).toEqual(['reply', 'pay', 'confirm', 'tasks'])
    expect(groups[0]!.title).toBe('Needs a reply')
  })
  it('a group with a due soon item comes first', () => {
    const groups = groupTodoItems([
      item({ id: 'r', group: 'reply' }),
      item({ id: 'p', group: 'pay', dueSoon: true }),
    ])
    expect(groups.map((g) => g.key)).toEqual(['pay', 'reply'])
  })
  it('due dates order the items inside a group, missing dates last', () => {
    const groups = groupTodoItems([
      item({ id: 'late', group: 'reply', dueAt: '2026-12-03T16:00:00-08:00' }),
      item({ id: 'none', group: 'reply' }),
      item({ id: 'early', group: 'reply', dueAt: '2026-12-01T16:00:00-08:00' }),
    ])
    expect(groups[0]!.items.map((i) => i.id)).toEqual(['early', 'late', 'none'])
  })
  it('done items never appear in a group', () => {
    const groups = groupTodoItems([
      item({ id: 'd', group: 'reply', state: 'done' }),
      item({ id: 'r', group: 'reply' }),
    ])
    expect(groups[0]!.items.map((i) => i.id)).toEqual(['r'])
  })
  it('without any group from the server the list stays flat', () => {
    expect(groupTodoItems([item({ id: 'a' }), item({ id: 'b', kind: 'pay' })])).toEqual([])
  })
  it('items without a group join tasks once grouping starts', () => {
    const groups = groupTodoItems([item({ id: 'a' }), item({ id: 'r', group: 'reply' })])
    expect(groups.map((g) => g.key)).toEqual(['reply', 'tasks'])
    expect(groups[1]!.items.map((i) => i.id)).toEqual(['a'])
  })
})
