export interface SlotRef {
  date: string
  startMin: number
  endMin: number
}

export type Surface = 'none' | 'menu' | 'sheet'

export interface SelectionState {
  slot: SlotRef | null
  surface: Surface
}

export const NO_SELECTION: SelectionState = { slot: null, surface: 'none' }

export type SelectionEvent =
  | { type: 'pick-empty'; slot: SlotRef }
  | { type: 'pick-fragment'; slot: SlotRef }
  | { type: 'menu-choose' }
  | { type: 'hold' }
  | { type: 'dismiss' }
  | { type: 'context-change' }

export function selectionReducer(state: SelectionState, event: SelectionEvent): SelectionState {
  switch (event.type) {
    case 'pick-empty':
      return state.surface === 'none' || state.surface === 'menu' ? { slot: event.slot, surface: 'menu' } : state
    case 'pick-fragment':
      return state.surface === 'none' ? { slot: event.slot, surface: 'sheet' } : state
    case 'menu-choose':
      return state.surface === 'menu' && state.slot ? { slot: state.slot, surface: 'sheet' } : state
    case 'hold':
      return state.slot ? { slot: state.slot, surface: 'none' } : state
    case 'dismiss':
    case 'context-change':
      return NO_SELECTION
  }
}

export const slotKey = (slot: SlotRef): string => `${slot.date}T${slot.startMin}-${slot.endMin}`

export const isSelected = (state: SelectionState, slot: SlotRef): boolean =>
  Boolean(state.slot) && slotKey(state.slot as SlotRef) === slotKey(slot)
