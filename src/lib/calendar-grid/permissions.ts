import type { GridMeta } from './read'

export const COURTLESS_REASON = 'courts_none_listed'

export type GridMode = 'full' | 'courtless' | 'read_only'

export interface GridPermissions {
  mode: GridMode
  mountable: boolean
  make: boolean
  save: boolean
  editSpans: boolean
  block: boolean
  prompt: boolean
}

type Capabilities = GridMeta['capabilities']
type Gate = { allowed: boolean; blockedBy: string[] }

const gate = (capabilities: Capabilities, key: 'create' | 'edit' | 'remove'): Gate => {
  const raw = capabilities[key]
  if (!raw || typeof raw.allowed !== 'boolean') return { allowed: false, blockedBy: [] }
  return { allowed: raw.allowed, blockedBy: Array.isArray(raw.blockedBy) ? raw.blockedBy : [] }
}

export function gridPermissions(meta: Pick<GridMeta, 'capabilities' | 'prerequisite' | 'courts' | 'blockAllowed'>): GridPermissions {
  const create = gate(meta.capabilities, 'create')
  const edit = gate(meta.capabilities, 'edit')
  const remove = gate(meta.capabilities, 'remove')
  const full = create.allowed && edit.allowed && remove.allowed
  const courtless = !full && meta.prerequisite === null && meta.courts.list.length === 0
    && [create, edit, remove].every((g) => !g.allowed && g.blockedBy.length === 1 && g.blockedBy[0] === COURTLESS_REASON)
  const mode: GridMode = full ? 'full' : courtless ? 'courtless' : 'read_only'
  return {
    mode,
    mountable: mode !== 'read_only',
    make: mode !== 'read_only',
    save: mode === 'full',
    editSpans: edit.allowed && remove.allowed,
    block: meta.blockAllowed,
    prompt: mode === 'courtless',
  }
}
