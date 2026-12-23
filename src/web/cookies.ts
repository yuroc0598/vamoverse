export const webCookieName = () => (process.env.NODE_ENV === 'production' ? '__Host-vamo_session' : 'vamo_session')

export const webCookieOptions = (maxAge?: number) => ({ httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'lax' as const, path: '/', maxAge: maxAge ?? 30 * 24 * 60 * 60 })
