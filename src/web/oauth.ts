export type AssistantScope = 'read' | 'write'

export const ASSISTANT_SCOPES = ['read', 'write'] as const

export function isAssistantScope(value: string): value is AssistantScope {
  return (ASSISTANT_SCOPES as readonly string[]).includes(value)
}

export function normalizeScopes(raw: string | string[] | null | undefined): AssistantScope[] {
  const list = Array.isArray(raw) ? raw : (raw ?? '').split(/\s+/).filter(Boolean)
  const scopes = [...new Set(list.filter(isAssistantScope))]
  scopes.sort()
  return scopes
}
