import { appUrl } from '../../config'

export const OAUTH_BASE_PATH = '/api/oauth'
export const OAUTH_CONSENT_PATH = '/oauth/consent'

export const ASSISTANT_SCOPES = ['read', 'write'] as const
export type AssistantScope = (typeof ASSISTANT_SCOPES)[number]

export const OFFLINE_ACCESS_SCOPE = 'offline_access'

export const OAUTH_ALLOWED_SCOPES = [...ASSISTANT_SCOPES, OFFLINE_ACCESS_SCOPE]

export const OAUTH_TOKEN_PREFIX = 'vamo_at_'
export const OAUTH_REFRESH_PREFIX = 'vamo_rt_'

export const OAUTH_ACCESS_SECONDS = 60 * 60
export const OAUTH_REFRESH_SECONDS = 30 * 24 * 60 * 60
export const OAUTH_CODE_SECONDS = 10 * 60
export const OAUTH_LOGIN_SESSION_SECONDS = 60 * 60

export const DCR_REGISTER_WINDOW_SECONDS = 60
export const DCR_REGISTER_MAX = 5

export function oauthBaseUrl(): string {
  return `${appUrl()}${OAUTH_BASE_PATH}`
}

export function oauthIssuer(): string {
  return `${appUrl()}${OAUTH_BASE_PATH}`
}

export function mcpResourceUrl(): string {
  return `${appUrl()}/api/mcp`
}

export function isAssistantScope(value: string): value is AssistantScope {
  return (ASSISTANT_SCOPES as readonly string[]).includes(value)
}

export function normalizeScopes(raw: string | string[] | null | undefined): AssistantScope[] {
  const list = Array.isArray(raw) ? raw : (raw ?? '').split(/\s+/).filter(Boolean)
  const scopes = [...new Set(list.filter(isAssistantScope))]
  scopes.sort()
  return scopes
}
