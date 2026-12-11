import { betterAuth } from 'better-auth'
import { kyselyAdapter } from '@better-auth/kysely-adapter'
import { mcp } from '@better-auth/mcp'
import { cimd } from '@better-auth/cimd'
import { Kysely, PostgresDialect } from 'kysely'
import { db, sharedPool, type Db } from '../../db'
import { appUrl, secret } from '../../config'
import {
  DCR_REGISTER_MAX,
  DCR_REGISTER_WINDOW_SECONDS,
  OAUTH_ACCESS_SECONDS,
  OAUTH_ALLOWED_SCOPES,
  OAUTH_BASE_PATH,
  OAUTH_CODE_SECONDS,
  OAUTH_CONSENT_PATH,
  OAUTH_LOGIN_SESSION_SECONDS,
  OAUTH_REFRESH_SECONDS,
  OAUTH_REFRESH_PREFIX,
  OAUTH_TOKEN_PREFIX,
  mcpResourceUrl,
} from './config'
import { createCimdTransport, isMetadataDocumentUrlAllowed } from './cimd-transport'

export const oauthOptions = {
  baseURL: appUrl(),
  basePath: OAUTH_BASE_PATH,
  secret: secret('AUTH_SECRET'),
  session: {
    expiresIn: OAUTH_LOGIN_SESSION_SECONDS,
  },
  rateLimit: { enabled: true },
}

function pluginOptions() {
  return [
    mcp({
      resource: mcpResourceUrl(),
      loginPage: '/api/oauth/login',
      consentPage: OAUTH_CONSENT_PATH,
      scopes: [...OAUTH_ALLOWED_SCOPES],
      clientRegistrationDefaultScopes: [...OAUTH_ALLOWED_SCOPES],
      clientRegistrationAllowedScopes: [...OAUTH_ALLOWED_SCOPES],
      allowDynamicClientRegistration: true,
      allowUnauthenticatedClientRegistration: true,
      clientRegistrationRequirePKCE: true,
      clientRegistrationDefaultApplicationType: 'infer' as const,
      grantTypes: ['authorization_code', 'refresh_token'],
      validateRedirectUri: (redirectUri: string, _registeredUris: readonly string[], defaultResult: boolean) => {
        if (!defaultResult) return false
        let url: URL
        try {
          url = new URL(redirectUri)
        } catch {
          return false
        }
        if (url.username || url.password || url.hash) return false
        return true
      },
      disableJwtPlugin: true,
      accessTokenExpiresIn: OAUTH_ACCESS_SECONDS,
      refreshTokenExpiresIn: OAUTH_REFRESH_SECONDS,
      codeExpiresIn: OAUTH_CODE_SECONDS,
      prefix: { opaqueAccessToken: OAUTH_TOKEN_PREFIX, refreshToken: OAUTH_REFRESH_PREFIX },
      rateLimit: {
        register: { window: DCR_REGISTER_WINDOW_SECONDS, max: DCR_REGISTER_MAX },
        token: { window: 60, max: 30 },
        authorize: { window: 60, max: 30 },
        revoke: { window: 60, max: 30 },
        introspect: { window: 60, max: 100 },
        userinfo: { window: 60, max: 60 },
      },
    }),
    cimd({
      fetchClientMetadataResource: createCimdTransport(),
      metadataProfile: 'mcp-2026-07-28' as const,
      isMetadataDocumentUrlAllowed: (clientIdUrl: string) => isMetadataDocumentUrlAllowed(clientIdUrl),
    }),
  ]
}

function buildAuth() {
  const kysely = new Kysely<Record<string, Record<string, unknown>>>({
    dialect: new PostgresDialect({ pool: sharedPool() }),
  })
  return betterAuth({ ...oauthOptions, plugins: pluginOptions(), database: kyselyAdapter(kysely, { type: 'postgres' }) })
}

export function buildOAuthOptionsForMigration(db: unknown) {
  return { ...oauthOptions, plugins: pluginOptions(), database: db }
}

export type OAuthAuth = ReturnType<typeof buildAuth>

let cached: { pool: unknown; auth: OAuthAuth } | null = null

export function getOAuthAuth(): OAuthAuth {
  const pool = sharedPool()
  if (!cached || cached.pool !== pool) cached = { pool, auth: buildAuth() }
  return cached.auth
}

/** Drops the cached instance so the next caller rebuilds (re-running resource seeding).
 *  Tests call this in beforeEach: table truncation otherwise wipes seeded rows the
 *  instance believes exist. Mirrors a server restart. */
export function dropOAuthAuthCache(): void {
  cached = null
}

export function oauthDb(): Db {
  return db
}
