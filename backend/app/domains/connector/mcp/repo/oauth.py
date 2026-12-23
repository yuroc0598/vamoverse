from __future__ import annotations

OAUTH_USER_GET = 'SELECT id FROM "user" WHERE id = $1'

OAUTH_USER_UPDATE = 'UPDATE "user" SET email = $2, name = $3, "updatedAt" = now() WHERE id = $1'

OAUTH_USER_INSERT = 'INSERT INTO "user" (id, email, "emailVerified", name, "createdAt", "updatedAt") VALUES ($1, $2, true, $3, now(), now())'

OAUTH_USER_DELETE = 'DELETE FROM "user" WHERE id = $1'

LOGIN_SESSION_INSERT = 'INSERT INTO "session" (id, token, "userId", "expiresAt", "createdAt", "updatedAt", "ipAddress", "userAgent") VALUES ($1, $2, $3, $4, now(), now(), \'\', \'\')'

LOGIN_SESSION_GET = 'SELECT id, token, "userId", "expiresAt", "createdAt" FROM "session" WHERE token = $1'

LOGIN_SESSIONS_CLEAR = 'DELETE FROM "session" WHERE "userId" = $1'

OAUTH_ACCOUNT_CLEAR = (
    'DELETE FROM "oauthAccessToken" WHERE "userId" = $1',
    'DELETE FROM "oauthRefreshToken" WHERE "userId" = $1',
    'DELETE FROM "oauthConsent" WHERE "userId" = $1',
    'DELETE FROM "session" WHERE "userId" = $1',
)

ACCESS_TOKEN_GET = 'SELECT "userId", "clientId", "expiresAt" FROM "oauthAccessToken" WHERE token = $1 AND revoked IS NULL'


def token_lookup(table: str) -> str:
    if table == "oauthRefreshToken":
        return 'SELECT "userId", "clientId", "expiresAt" FROM "oauthRefreshToken" WHERE token = $1 AND revoked IS NULL'
    return ACCESS_TOKEN_GET


ACCESS_TOKEN_INSERT = (
    'INSERT INTO "oauthAccessToken" (id, token, "clientId", "sessionId", "userId", "referenceId",'
    ' "authorizationCodeId", scopes, resources, "refreshId", "requestedUserInfoClaims", confirmation,'
    ' "expiresAt", "createdAt") VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)'
)

REFRESH_TOKEN_INSERT = (
    'INSERT INTO "oauthRefreshToken" (id, token, "clientId", "sessionId", "userId", "referenceId",'
    ' "authorizationCodeId", scopes, resources, "authTime", "requestedUserInfoClaims", confirmation,'
    ' "expiresAt", "createdAt") VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)'
)

REFRESH_TOKEN_ROTATE = (
    'UPDATE "oauthRefreshToken" SET revoked = $2, "rotatedAt" = $2, "rotationReplayResponse" = $3,'
    ' "rotationReplayExpiresAt" = $4 WHERE id = $1 AND revoked IS NULL RETURNING id'
)

REFRESH_TOKEN_REVOKE_ONE = 'UPDATE "oauthRefreshToken" SET revoked = $2 WHERE id = $1 AND revoked IS NULL RETURNING id'

ACCESS_TOKENS_DELETE_REFRESH = 'DELETE FROM "oauthAccessToken" WHERE "refreshId" = $1'

REFRESH_TOKEN_REPLAY_STORE = 'UPDATE "oauthRefreshToken" SET "rotationReplayResponse" = $2 WHERE id = $1'

ACCESS_TOKEN_DELETE = 'DELETE FROM "oauthAccessToken" WHERE id = $1'

FAMILY_ACCESS_DELETE = 'DELETE FROM "oauthAccessToken" WHERE "clientId" = $1 AND "userId" = $2 AND "refreshId" IS NOT NULL'

FAMILY_REFRESH_DELETE = 'DELETE FROM "oauthRefreshToken" WHERE "clientId" = $1 AND "userId" = $2'

SESSION_BY_ID = 'SELECT id, "userId", "expiresAt", "createdAt" FROM "session" WHERE id = $1'

VERIFICATION_GET_ID = 'SELECT id, identifier, value, "expiresAt" FROM verification WHERE identifier = $1'

VERIFICATION_CONSUME = "DELETE FROM verification WHERE identifier = $1 RETURNING id"

ISSUED_TOKENS_DELETE = 'DELETE FROM "{table}" WHERE "authorizationCodeId" = $1'

USER_BASIC_GET = 'SELECT id, email, name, "emailVerified", image FROM "user" WHERE id = $1'

REFRESH_FULL_GET = (
    'SELECT id, token, "clientId", "sessionId", "userId", "referenceId", "authorizationCodeId", scopes, resources,'
    ' "authTime", "requestedUserInfoClaims", confirmation, revoked, "rotatedAt", "rotationReplayResponse",'
    ' "rotationReplayExpiresAt", "expiresAt", "createdAt" FROM "oauthRefreshToken" WHERE token = $1'
)

ACCESS_FULL_GET = (
    'SELECT id, token, "clientId", "sessionId", "userId", "referenceId", "authorizationCodeId", scopes, resources,'
    ' "refreshId", "requestedUserInfoClaims", confirmation, revoked, "expiresAt", "createdAt" FROM "oauthAccessToken" WHERE token = $1'
)

TOKENS_CLEAR_CLIENT = (
    'DELETE FROM "oauthAccessToken" WHERE "userId" = $1 AND "clientId" = $2',
    'DELETE FROM "oauthRefreshToken" WHERE "userId" = $1 AND "clientId" = $2',
    'DELETE FROM "oauthConsent" WHERE "userId" = $1 AND "clientId" = $2',
)

TOKENS_CLEAR_USER = (
    'DELETE FROM "oauthAccessToken" WHERE "userId" = $1',
    'DELETE FROM "oauthRefreshToken" WHERE "userId" = $1',
    'DELETE FROM "oauthConsent" WHERE "userId" = $1',
)

ASSISTANT_GRANTS_LIST = (
    'SELECT client_id AS "clientId", client_name AS "clientName", scopes,'
    ' created_at AS "createdAt", last_used_at AS "lastUsedAt"'
    " FROM assistant_grants WHERE user_id = $1 AND revoked_at IS NULL ORDER BY created_at, client_id"
)

ASSISTANT_GRANT_UPSERT = (
    "INSERT INTO assistant_grants (user_id, client_id, client_name, scopes, roles)"
    " VALUES ($1, $2, $3, $4, '{}')"
    " ON CONFLICT (user_id, client_id)"
    " DO UPDATE SET client_name = EXCLUDED.client_name, scopes = EXCLUDED.scopes,"
    " roles = '{}', revoked_at = NULL"
)

ASSISTANT_GRANT_REVOKE = (
    'UPDATE assistant_grants SET revoked_at = now() WHERE user_id = $1 AND client_id = $2 AND revoked_at IS NULL RETURNING client_id AS "clientId"'
)

ASSISTANT_GRANTS_REVOKE_ALL = 'UPDATE assistant_grants SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL RETURNING client_id AS "clientId"'

OAUTH_CLIENT_GET = (
    'SELECT "clientId", name, "clientSecret", scopes, "redirectUris", disabled, "tokenEndpointAuthMethod",'
    ' "applicationType", "grantTypes", "requirePKCE" FROM "oauthClient" WHERE "clientId" = $1'
)

OAUTH_CLIENT_INSERT = (
    'INSERT INTO "oauthClient" ("id", "clientId", "clientSecret", name, uri, icon, contacts, tos, policy,'
    ' "softwareId", "softwareVersion", "softwareStatement", scopes, "redirectUris", "postLogoutRedirectUris",'
    ' jwks, "jwksUri", "tokenEndpointAuthMethod", "applicationType", "grantTypes", "responseTypes",'
    ' "subjectType", "dpopBoundAccessTokens", disabled, "clientCredentialsScopes", "createdAt", "updatedAt")'
    " VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22, $23, false, '[]', now(), now())"
)

OAUTH_RESOURCE_GET = 'SELECT identifier, name, "allowedScopes" FROM "oauthResource" WHERE identifier = $1'

OAUTH_RESOURCE_MCP = 'SELECT identifier FROM "oauthResource" WHERE identifier = $1'

OAUTH_RESOURCE_SEED = 'INSERT INTO "oauthResource" ("id", identifier, name, "accessTokenTtl", "refreshTokenTtl", "signingAlgorithm", "signingKeyId", "allowedScopes", "customClaims", "dpopBoundAccessTokensRequired", disabled, "createdAt", "updatedAt", "policyVersion", metadata) VALUES ($1, $2, $3, NULL, NULL, NULL, NULL, NULL, NULL, false, false, now(), now(), 1, NULL) ON CONFLICT DO NOTHING'

OAUTH_CLIENT_RESOURCE_LINK = 'INSERT INTO "oauthClientResource" ("id", "clientId", "resourceId", "createdAt") VALUES ($1, $2, $3, now()) ON CONFLICT DO NOTHING'

OAUTH_CLIENT_RESOURCES = 'SELECT "resourceId" FROM "oauthClientResource" WHERE "clientId" = $1'

VERIFICATION_INSERT = 'INSERT INTO verification (id, identifier, value, "expiresAt", "createdAt", "updatedAt") VALUES ($1, $2, $3, $4, now(), now())'

ASSERTION_CLIENT_GET = 'SELECT "clientId", disabled, "tokenEndpointAuthMethod", jwks, "jwksUri", "clientDiscoveryId" FROM "oauthClient" WHERE "clientId" = $1'

ASSERTION_INSERT = 'INSERT INTO "oauthClientAssertion" (id, "expiresAt") VALUES ($1, $2)'

ASSERTION_GET = 'SELECT id FROM "oauthClientAssertion" WHERE id = $1'

CONSENT_GET = 'SELECT * FROM "oauthConsent" WHERE "clientId" = $1 AND "userId" = $2'

CONSENT_UPDATE = (
    'UPDATE "oauthConsent" SET scopes = $3, resources = $4, "requestedUserInfoClaims" = $5, "updatedAt" = now() WHERE "clientId" = $1 AND "userId" = $2'
)

CONSENT_INSERT = (
    'INSERT INTO "oauthConsent" ("id", "clientId", "userId", scopes, resources,'
    ' "requestedUserInfoClaims", "createdAt", "updatedAt")'
    " VALUES ($1, $2, $3, $4, $5, $6, now(), now())"
)

CONSENT_BLOCK_FOR = (
    'SELECT u.adult_confirmed_at IS NOT NULL AS "adultConfirmed",'
    " u.onboarded_at IS NOT NULL AS onboarded,"
    ' p.guardian_user_id AS "guardianUserId", p.birth_date AS "birthDate", p.birth_year AS "birthYear"'
    " FROM users u LEFT JOIN players p ON p.user_id = u.id AND p.removed_at IS NULL"
    " WHERE u.id = $1"
)
MESSAGE_SENT_VIA = "UPDATE messages SET sent_via = $1 WHERE id = $2"
