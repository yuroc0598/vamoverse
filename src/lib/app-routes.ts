export interface AppRoute {
  pattern: string
  screen: string
  target: 'native' | 'safari'
  query?: string[]
  public?: boolean
}

const native = (pattern: string, screen: string, extra: Partial<AppRoute> = {}): AppRoute => ({ pattern, screen, target: 'native', ...extra })
const safari = (pattern: string): AppRoute => ({ pattern, screen: 'safari', target: 'safari', public: true })

export const APP_ROUTES: AppRoute[] = [
  native('/', 'home', { public: true }),
  native('/login', 'signIn', { public: true, query: ['next', 'step'] }),
  native('/onboarding', 'onboarding', { query: ['next'] }),
  native('/level', 'levelGate', { query: ['next'] }),
  native('/today', 'today', { query: ['package'] }),
  native('/calendar', 'calendar', { query: ['view', 'date', 'who'] }),
  native('/calendar/week/:start', 'calendarWeek'),
  native('/lessons', 'lessons'),
  native('/hitting', 'hitting'),
  native('/sessions', 'sessions'),
  native('/students', 'students'),
  native('/invite', 'invite'),
  native('/find', 'find', { public: true, query: ['type', 'area', 'q'] }),
  native('/p/:slug', 'provider', { public: true, query: ['invite', 'from'] }),
  native('/q/:code', 'qrConnect', { public: true }),
  native('/s/:id', 'session', { public: true, query: ['cancelled', 'players'] }),
  native('/series/:id', 'series', { public: true }),
  native('/b/:id', 'booking', { public: true, query: ['t', 'paid', 'from'] }),
  native('/schedule', 'schedule', { query: ['week'] }),
  native('/sessions/detail', 'sessionDetail', { query: ['side', 'session', 'booking', 'filter'] }),
  native('/sessions/:id', 'sessionManage', { query: ['from'] }),
  native('/offerings/new', 'offeringNew', { query: ['kind', 'date', 'time', 'for'] }),
  native('/lessons/new', 'lessonNew', { query: ['date', 'time'] }),
  native('/offerings/:id', 'offering'),
  native('/crew', 'crew', { query: ['q'] }),
  native('/crew/:id', 'student'),
  native('/events', 'hosting', { query: ['scope', 'kind'] }),
  native('/events/new', 'eventNew', { query: ['kind', 'date'] }),
  native('/events/:id/edit', 'eventEdit'),
  native('/events/:id/days/:dayId', 'eventAttendance'),
  native('/events/:id', 'eventManage', { query: ['tab'] }),
  native('/e/:id/draws/:optionId', 'eventDraw', { public: true }),
  native('/e/:id', 'event', { public: true, query: ['option', 'partner', 'players'] }),
  native('/r/:id', 'registration', { query: ['t', 'paid'] }),
  native('/money', 'money', { query: ['month', 'returned'] }),
  native('/messages', 'messages'),
  native('/messages/new', 'newChat'),
  native('/messages/requests/:requestId', 'connectionRequest'),
  native('/messages/:id/info', 'conversationInfo'),
  native('/messages/:id', 'conversation'),
  native('/people/:playerId', 'person', { query: ['from'] }),
  native('/players/:userId', 'player'),
  native('/notifications', 'notifications'),
  native('/me', 'settings'),
  native('/settings', 'settings'),
  native('/settings/account', 'settingsAccount'),
  native('/settings/family', 'settingsFamily', { query: ['welcome'] }),
  native('/settings/business', 'settingsBusiness', { query: ['welcome'] }),
  native('/me/public-page', 'publicPageEdit'),
  native('/me/my-page/edit', 'myPageEdit'),
  native('/me/public', 'publicPage'),
  native('/me/prices', 'prices'),
  native('/me/cancel-rules', 'cancelRules'),
  native('/settings/payments', 'settingsPayments'),
  native('/settings/calendar', 'settingsCalendar'),
  native('/settings/coaching/courts', 'coachingCourts'),
  native('/settings/coaching/courts/:id/rename', 'renameCourt'),
  native('/settings/coaching/gap', 'coachingGap'),
  native('/settings/payouts', 'settingsPayouts', { query: ['refresh', 'returned', 'subscribed', 'canceled'] }),
  native('/settings/getting-paid', 'settingsGettingPaid'),
  safari('/admin'),
  safari('/privacy'),
  safari('/terms'),
  safari('/oauth/consent'),
]

export const WEB_ONLY_PAGES = ['/dev/simulate', '/pay/return', '/money/how-i-get-paid', '/help', '/help/contact', '/settings/legal', '/settings/profile', '/settings/profile/:field', '/settings/profile/mobile', '/settings/profile/player', '/settings/notifications', '/settings/privacy', '/settings/password', '/settings/delete', '/me/my-page', '/me/share', '/calendar/gap', '/calendar/courts', '/messages/new-group', '/messages/:id/settings', '/messages/:id/settings/report', '/messages/:id/search', '/messages/:id/info/announce', '/messages/:id/info/notifications', '/messages/:id/info/posting', '/messages/todo', '/messages/todo/:id', '/settings/connections', '/oauth/consent']

export interface RouteMatch { route: AppRoute; params: Record<string, string>; query: Record<string, string> }

export function matchAppRoute(link: string): RouteMatch | null {
  const url = new URL(link, 'https://app.invalid')
  const segments = url.pathname.split('/').filter(Boolean)
  for (const route of APP_ROUTES) {
    const pattern = route.pattern.split('/').filter(Boolean)
    if (pattern.length !== segments.length) continue
    const params: Record<string, string> = {}
    if (!pattern.every((p, i) => {
      if (!p.startsWith(':')) return p === segments[i]
      try {
        params[p.slice(1)] = decodeURIComponent(segments[i])
        return true
      } catch {
        return false
      }
    })) continue
    const query: Record<string, string> = {}
    for (const key of route.query ?? []) {
      const value = url.searchParams.get(key)
      if (value !== null) query[key] = value
    }
    return { route, params, query }
  }
  return null
}
