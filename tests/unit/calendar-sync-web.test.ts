import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { CALENDAR_COPY } from '@/lib/format'
import { ApiError } from '@/lib/api'
import {
  claimOnce, connectedLabel, goneNote, notSetupNote, signInAgain, SYNC_COPY, type ProviderConnection, type SyncCalendar, type SyncProvider, type SyncSource, type SyncTicket,
} from '@/lib/calendar-sync'

const stubRow = (provider: SyncProvider, available: boolean): ProviderConnection => ({
  provider,
  available,
  state: 'not_connected',
  calendarName: null,
  lastSyncedAt: null,
  note: null,
})

function stubSyncSource(seed?: { available?: boolean; rows?: Partial<Record<SyncProvider, ProviderConnection>> }): SyncSource {
  const available = seed?.available ?? true
  const rows: Record<SyncProvider, ProviderConnection> = {
    google: { ...stubRow('google', available), ...seed?.rows?.google, provider: 'google', available },
    outlook: { ...stubRow('outlook', available), ...seed?.rows?.outlook, provider: 'outlook', available },
  }
  const lists: Record<SyncProvider, SyncCalendar[]> = {
    google: [{ ref: 'personal', name: 'Personal', primary: true }, { ref: 'tennis', name: 'Tennis', primary: false }],
    outlook: [{ ref: 'personal', name: 'Personal', primary: true }, { ref: 'tennis', name: 'Tennis', primary: false }],
  }
  const row = (provider: SyncProvider) => ({ ...rows[provider] })
  return {
    connections: async () => ({ providers: [row('google'), row('outlook')] }),
    authorize: async () => ({ authorizeUrl: 'https://consent.example/allow', expiresAt: new Date(Date.now() + 600000).toISOString() }),
    claim: async (provider) => {
      rows[provider] = { ...rows[provider], state: 'choose_calendar' }
      return row(provider)
    },
    calendars: async (provider) => lists[provider].map((calendar) => ({ ...calendar })),
    choose: async (provider, ref) => {
      const found = lists[provider].find((calendar) => calendar.ref === ref) ?? lists[provider][0]
      rows[provider] = { ...rows[provider], state: 'connected', calendarName: found.name, lastSyncedAt: new Date().toISOString() }
      return row(provider)
    },
    remove: async (provider) => {
      rows[provider] = { ...rows[provider], state: 'not_connected', calendarName: null, lastSyncedAt: null }
      return row(provider)
    },
  }
}

const sync = readFileSync('src/app/(app)/settings/calendar/calendar-sync.tsx', 'utf8')
const detail = readFileSync('src/components/calendar-sync/provider-detail.tsx', 'utf8')
const lib = readFileSync('src/lib/calendar-sync.ts', 'utf8')
const page = readFileSync('src/app/(app)/settings/calendar/page.tsx', 'utf8')
const providerPage = readFileSync('src/app/(app)/settings/calendar/[provider]/page.tsx', 'utf8')

describe('calendar sync (66, 118, 119)', () => {
  it('lists Apple, Google and Outlook, each on its own row', () => {
    expect(CALENDAR_COPY.appleHeading).toBe('Apple Calendar')
    expect(CALENDAR_COPY.googleHeading).toBe('Google Calendar')
    expect(CALENDAR_COPY.outlookHeading).toBe('Outlook')
    expect(CALENDAR_COPY.notConnected).toBe('Not connected')
    expect(sync).toContain('CALENDAR_COPY.appleHeading')
    expect(sync).toContain('CALENDAR_COPY.googleHeading')
    expect(sync).toContain('CALENDAR_COPY.outlookHeading')
    expect(sync).toContain('<CalendarDays')
    expect(sync).toContain('text-[#4F7463]')
    expect(sync).toContain('text-[17px] font-medium')
    expect(sync).toContain('truncate text-[13px] text-muted-foreground')
    expect(sync).toContain("red ? 'text-[13px] text-[#A7202D]'")
  })
  it('subscribes Apple through the webcal link behind its page', () => {
    expect(sync).toContain('href={feed.webcalUrl}')
    expect(sync).toContain('CALENDAR_COPY.appleAction')
    expect(sync).toContain('CALENDAR_COPY.appleNote')
    expect(CALENDAR_COPY.appleAction).toBe('Add to Apple Calendar')
  })
  it('connects Google and Outlook through consent, then a calendar list', () => {
    expect(sync).toContain('source.authorize(provider)')
    expect(sync).toContain('window.location.assign(answer.authorizeUrl)')
    expect(sync).toContain('SYNC_COPY.switch')
    expect(sync).toContain('source.connections()')
    expect(sync).toContain('signInAgain')
    expect(sync).toContain('text-[#A7202D]')
    expect(detail).toContain('const ticket = useRef<SyncTicket | null>(null)')
    expect(detail).toContain('if (grant) await claimOnce(ticket, source, provider, grant)')
    expect(detail).not.toContain('source.claim(')
    expect(detail).toContain('source.choose(provider, ref)')
    expect(detail).toContain("active: row?.state === 'connected'")
    expect(detail).toContain('SYNC_COPY.promise')
    expect(detail).toContain('min-h-[54px]')
    expect(detail).toContain('toast.success(SYNC_COPY.connectedToast)')
    expect(detail).toContain('animate-spin')
    expect(providerPage).toContain('SYNC_COPY.chooseCalendar')
    expect(providerPage).toContain('tone="bar"')
    expect(page).toContain('tone="bar"')
    expect(SYNC_COPY.switch).toBe('Switch')
    expect(SYNC_COPY.chooseCalendar).toBe('Choose a calendar')
    expect(SYNC_COPY.promise).toBe('Your lessons and bookings are added to the calendar you pick.')
    expect(SYNC_COPY.connectedToast).toBe('Calendar connected.')
    expect(connectedLabel('Tennis')).toBe('Connected · Tennis')
    expect(signInAgain('Tennis')).toBe('Sign in again · Tennis')
  })
  it('calls the contract paths', () => {
    expect(lib).toContain("url: '/v1/calendar/connections'")
    expect(lib).toContain("url: '/v1/calendar/connections/{provider}/authorization'")
    expect(lib).toContain("url: '/v1/calendar/connections/{provider}/grant'")
    expect(lib).toContain("url: '/v1/calendar/connections/{provider}/calendars'")
    expect(lib).toContain("url: '/v1/calendar/connections/{provider}'")
    expect(providerPage).toContain('query.grant ?? null')
    expect(providerPage).toContain('query.problem ?? null')
    expect(providerPage).toContain('ask(getSyncConnections)')
  })
  it('says one sentence with a way back on every problem', () => {
    expect(detail).toContain('SYNC_COPY.tryAgain')
    expect(detail).toContain('grant_other_account')
    expect(detail).toContain('needs_permission')
    expect(detail).toContain("reason === 'calendar_gone'")
    expect(detail).toContain('SYNC_COPY.loadFailed')
    expect(detail).toContain('SYNC_COPY.noCalendars')
    expect(detail).toContain('goneNote(title, row.calendarName)')
    expect(SYNC_COPY.denied).toBe('Nothing was connected.')
    expect(SYNC_COPY.expired).toBe('That took too long. Nothing was connected.')
    expect(SYNC_COPY.scope).toBe('Both permissions are needed to add your lessons. Nothing was connected.')
    expect(SYNC_COPY.failed).toBe('That didn’t work. Nothing was connected.')
    expect(SYNC_COPY.loadFailed).toBe('Your calendars can’t be loaded right now.')
    expect(SYNC_COPY.noCalendars).toBe('No calendars available.')
    expect(goneNote('Google Calendar', 'Tennis')).toBe('The calendar Tennis isn’t in Google Calendar any more. Choose another one.')
  })
  it('says the provider is not set up when the server has no keys', () => {
    expect(detail).toContain('notSetupNote(title)')
    expect(notSetupNote('Google Calendar')).toBe('Google Calendar isn’t set up yet. Nothing is connected.')
    expect(notSetupNote('Outlook')).toBe('Outlook isn’t set up yet. Nothing is connected.')
  })
  it('disconnects a connected calendar after asking, in red on white', () => {
    expect(sync).toContain('removeSyncConnection')
    expect(sync).toContain('CALENDAR_COPY.disconnectTitle')
    expect(sync).toContain('CALENDAR_COPY.disconnectMessage')
    expect(sync).toContain('role="alertdialog"')
    expect(sync).toContain('EP.confirm.top')
    expect(sync).toContain('EP.confirm.title')
    expect(sync).toContain('text-emerald-pearl-alert-red')
    expect(CALENDAR_COPY.disconnectTitle).toBe('Disconnect calendar?')
    expect(CALENDAR_COPY.disconnectMessage).toBe('Your bookings stay in Vamoverse.')
    expect(CALENDAR_COPY.disconnected).toBe('Calendar disconnected.')
  })
  it('keeps the private link with copy and a reset that asks', () => {
    expect(sync).toContain('CALENDAR_COPY.privateTitle')
    expect(sync).toContain('CALENDAR_COPY.privateBlurb')
    expect(sync).toContain('navigator.clipboard.writeText(url)')
    expect(sync).toContain('copyLink(feed.httpsUrl)')
    expect(sync).toContain('CALENDAR_COPY.resetTitle')
    expect(sync).toContain('CALENDAR_COPY.resetMessage')
    expect(sync).toContain('resetCalendarFeed')
    expect(page).toContain('ask(createCalendarFeed)')
    expect(CALENDAR_COPY.privateTitle).toBe('Private calendar link')
    expect(CALENDAR_COPY.resetTitle).toBe('Make a new link?')
    expect(CALENDAR_COPY.resetMessage).toBe('The old one stops working in every calendar that uses it.')
    expect(CALENDAR_COPY.copied).toBe('Link copied.')
  })
  it('walks the whole flow against the contract-shaped stub', async () => {
    const source = stubSyncSource()
    const first = await source.connections()
    expect(first.providers.map((row) => [row.provider, row.available, row.state])).toEqual([
      ['google', true, 'not_connected'],
      ['outlook', true, 'not_connected'],
    ])
    const claimed = await source.claim('google', 'grant-1')
    expect([claimed.state, claimed.calendarName]).toEqual(['choose_calendar', null])
    const calendars = await source.calendars('google')
    expect(calendars.map((calendar) => calendar.name)).toEqual(['Personal', 'Tennis'])
    const chosen = await source.choose('google', 'tennis')
    expect([chosen.state, chosen.calendarName]).toEqual(['connected', 'Tennis'])
    const removed = await source.remove('google')
    expect([removed.state, removed.calendarName]).toEqual(['not_connected', null])
    const missing = stubSyncSource({ available: false })
    const without = await missing.connections()
    expect(without.providers.every((row) => !row.available)).toBe(true)
  })

  describe.each<SyncProvider>(['google', 'outlook'])('%s redeems its one-time ticket only once', (provider) => {
    const refused = (reason: string) => new ApiError('no', 409, 'conflict', { reason })
    const page = (fails: { claim?: (nth: number) => unknown; list?: (nth: number) => unknown; choose?: (nth: number) => unknown } = {}) => {
      const source = stubSyncSource()
      const real = { ...source }
      const sent = { claim: 0, list: 0, choose: 0 }
      const step = (what: 'claim' | 'list' | 'choose') => {
        sent[what] += 1
        const problem = fails[what]?.(sent[what])
        if (problem) throw problem
      }
      source.claim = async (which, grant) => { step('claim'); return real.claim(which, grant) }
      source.calendars = async (which) => { step('list'); return real.calendars(which) }
      source.choose = async (which, ref) => { step('choose'); return real.choose(which, ref) }
      const ticket: { current: SyncTicket | null } = { current: null }
      const load = async (grant = 'one') => { await claimOnce(ticket, source, provider, grant); return (await source.calendars(provider)).map((found) => found.name) }
      return { source, sent, load, ticket }
    }
    const list = ['Personal', 'Tennis']

    it('when the page starts twice at the same moment, as in development', async () => {
      const { load, sent } = page()
      expect(await Promise.all([load(), load()])).toEqual([list, list])
      expect(sent.claim).toBe(1)
    })
    it('when the list fails and is asked for again', async () => {
      const { load, sent } = page({ claim: (nth) => nth > 1 && refused('grant_expired'), list: (nth) => nth === 1 && new Error('unreachable') })
      await expect(load()).rejects.toThrow('unreachable')
      expect(await load()).toEqual(list)
      expect(sent).toEqual({ claim: 1, list: 2, choose: 0 })
    })
    it('when the chosen calendar is gone and the list comes again', async () => {
      const { load, sent, source } = page({ claim: (nth) => nth > 1 && refused('grant_expired'), choose: (nth) => nth === 1 && refused('calendar_gone') })
      expect(await load()).toEqual(list)
      await expect(source.choose(provider, 'tennis')).rejects.toMatchObject({ reason: 'calendar_gone' })
      expect(await load()).toEqual(list)
      expect((await source.choose(provider, 'tennis')).calendarName).toBe('Tennis')
      expect(sent).toEqual({ claim: 1, list: 2, choose: 2 })
    })
    it.each(['grant_expired', 'grant_other_account'])('and a refused ticket stays refused, for both who ask: %s', async (reason) => {
      const { load, sent, ticket } = page({ claim: () => refused(reason) })
      const both = await Promise.allSettled([load(), load()])
      expect(both.map((one) => one.status === 'rejected' && (one.reason as ApiError).reason)).toEqual([reason, reason])
      expect([sent.claim, sent.list, ticket.current]).toEqual([1, 0, null])
      await expect(load()).rejects.toMatchObject({ reason })
      expect(sent.claim).toBe(2)
    })
    it('a request that never arrived is sent again, another ticket is a new one, and another page starts fresh', async () => {
      const { load, sent } = page({ claim: (nth) => nth === 1 && new Error('offline') })
      await expect(load()).rejects.toThrow('offline')
      expect(await load()).toEqual(list)
      expect(await load('two')).toEqual(list)
      expect(sent.claim).toBe(3)
      const next = page()
      await next.load()
      expect(next.sent.claim).toBe(1)
    })
  })
})
