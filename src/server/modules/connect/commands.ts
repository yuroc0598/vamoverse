import { z } from 'zod'
import { command } from '../../commands/define'
import { fail } from '../../errors'
import { connectorEnabled } from './flag'
import { allowConnectGrant, connectKey, connectScope, listConnectClients, listConnectGrants, revokeConnectGrant, updateConnectScopes } from './grants'

function requireConnector(): void {
  if (!connectorEnabled()) throw fail.forbidden('Connecting an AI agent is not on yet.', { reason: 'connector_off' })
}

export const connectCommands = {
  'connect.list': command({
    summary: 'Your connected AI agents: name, level (read only, or read and change), connected date, last used.',
    access: 'user',
    mutates: false,
    input: z.object({}),
    run: ({ actor, db }) => {
      requireConnector()
      return listConnectGrants(db, actor.userId)
    },
  }),

  'connect.updateScopes': command({
    summary: 'Change an agent’s level: Read only, or Read and change. Narrowing applies at once; adding access needs the Allow screen again.',
    access: 'user',
    mutates: true,
    input: z.object({ clientId: z.string(), scopes: z.array(connectScope).min(1) }),
    run: ({ actor, db }, { clientId, scopes }) => {
      requireConnector()
      return updateConnectScopes(db, actor.userId, clientId, scopes)
    },
  }),

  'connect.allow': command({
    summary: 'Allow an AI agent: records a pre-approval for a day. The agent signs in afterwards; the consent page approves within the chosen level.',
    access: 'user',
    mutates: true,
    input: z.object({ clientKey: connectKey, scopes: z.array(connectScope).min(1).max(2) }),
    run: ({ actor, db }, { clientKey, scopes }) => {
      requireConnector()
      return allowConnectGrant(db, actor.userId, clientKey, scopes)
    },
  }),

  'connect.revoke': command({
    summary: 'Disconnect an AI agent at once: its access is revoked immediately.',
    access: 'user',
    mutates: true,
    input: z.object({ clientId: z.string() }),
    run: ({ actor, db }, { clientId }) => {
      requireConnector()
      return revokeConnectGrant(db, actor.userId, clientId)
    },
  }),

  'connect.clients': command({
    summary: 'The agents you can add (Claude, ChatGPT, Other): name, address, and how to start connecting.',
    access: 'user',
    mutates: false,
    input: z.object({}),
    run: () => {
      requireConnector()
      return Promise.resolve(listConnectClients())
    },
  }),
}
