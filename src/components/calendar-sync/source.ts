"use client"
import { send } from '@/lib/client/actions'
import {
  authorizeSyncConnection,
  chooseSyncCalendar,
  claimSyncGrant,
  getSyncConnections,
  listSyncCalendars,
  removeSyncConnection,
  type SyncSource,
} from '@/lib/calendar-sync'

export const serverSyncSource: SyncSource = {
  connections: async () => send(getSyncConnections, {}),
  authorize: async (provider) => send(authorizeSyncConnection, { path: { provider }, body: { client: 'web' } }),
  claim: async (provider, grant) => send(claimSyncGrant, { path: { provider }, body: { grant } }),
  calendars: async (provider) => (await send(listSyncCalendars, { path: { provider } })).calendars,
  choose: async (provider, ref) => send(chooseSyncCalendar, { path: { provider }, body: { calendar: ref } }),
  remove: async (provider) => send(removeSyncConnection, { path: { provider } }),
}
