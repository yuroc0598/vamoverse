export interface DeleteRow {
  id: string
  title: string
  detail: string
  path: string
}

export interface DeleteOverview {
  toCancel: DeleteRow[]
  toSettle: DeleteRow[]
  canDelete: boolean
  children: { name: string }[]
}

const text = (value: unknown): string | null => (typeof value === 'string' && value ? value : null)

function rowsOf(value: unknown): DeleteRow[] {
  if (!Array.isArray(value)) return []
  const rows: DeleteRow[] = []
  for (const entry of value) {
    if (typeof entry !== 'object' || entry === null) continue
    const row = entry as Record<string, unknown>
    const id = text(row.id)
    const title = text(row.title)
    const path = text(row.path)
    if (!id || !title || !path) continue
    rows.push({ id, title, detail: text(row.detail) ?? '', path })
  }
  return rows
}

export function deleteOverviewOf(value: unknown): DeleteOverview {
  const root = (typeof value === 'object' && value !== null ? value : {}) as Record<string, unknown>
  const children: { name: string }[] = []
  if (Array.isArray(root.children)) {
    for (const entry of root.children) {
      const name = typeof entry === 'string' ? text(entry) : typeof entry === 'object' && entry !== null ? text((entry as Record<string, unknown>).name) : null
      if (name) children.push({ name })
    }
  }
  return {
    toCancel: rowsOf(root.toCancel),
    toSettle: rowsOf(root.toSettle),
    canDelete: root.canDelete === true,
    children,
  }
}
