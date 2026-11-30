import { APP_ROUTES } from '@/lib/app-routes'

const IOS_BUNDLE_ID = 'com.vamoverse.app'

const EXCLUDED_PATHS = ['/api/*', '/dev/*', '/pay/*', '/admin', '/admin/*', '/login', '/onboarding']

export function claimedPaths(): string[] {
  const skip = new Set(['home', 'signIn', 'onboarding'])
  const paths = APP_ROUTES
    .filter((route) => route.target === 'native' && !skip.has(route.screen))
    .map((route) => route.pattern.replace(/:[^/]+/g, '*'))
  return [...new Set(paths)]
}

export function appSiteAssociation(teamId: string) {
  return {
    applinks: {
      details: [{
        appIDs: [`${teamId}.${IOS_BUNDLE_ID}`],
        components: [
          ...EXCLUDED_PATHS.map((path) => ({ '/': path, exclude: true, comment: 'Stays on the web' })),
          ...claimedPaths().map((path) => ({ '/': path })),
        ],
      }],
    },
    webcredentials: { apps: [`${teamId}.${IOS_BUNDLE_ID}`] },
  }
}
