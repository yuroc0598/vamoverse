const missing = ['API_URL', 'INTERNAL_SECRET'].filter((name) => !(process.env[name] || '').trim())
if (process.env.VERCEL && missing.length) throw new Error(`Set ${missing.join(' and ')} in this project's settings, then deploy again.`)

const nextConfig = {
  poweredByHeader: false,
  devIndicators: false,
  logging: {
    incomingRequests: { ignore: [/^\/api\/calendar\/provider(?:[/?]|$)/, /^\/q(?:[/?]|$)/, /[?&]next=(?:[^&]*?next%(?:25)*3d)?(?:\/|%(?:25)*2f)q(?:\/|%(?:25)*2f|%(?:25)*3f|[&]|$)/i] },
  },
  experimental: {
    turbopackFileSystemCacheForDev: false,
  },
  distDir: process.env.NEXT_DIST_DIR || '.next',
  allowedDevOrigins: [
    '127.0.0.1',
    '*.local',
    '10.*.*.*',
    '192.168.*.*',
    ...Array.from({ length: 16 }, (_, i) => `172.${16 + i}.*.*`),
  ],
  typescript: {
    ignoreBuildErrors: false,
  },
  images: {
    unoptimized: false,
  },
  async rewrites() {
    const api = (process.env.API_URL || '').replace(/\/$/, '')
    if (!api) return []
    return {
      beforeFiles: [
        { source: '/api/:path*', destination: `${api}/api/:path*` },
        { source: '/v1/:path*', destination: `${api}/v1/:path*` },
        { source: '/.well-known/apple-app-site-association', destination: `${api}/.well-known/apple-app-site-association` },
        { source: '/.well-known/oauth-protected-resource/:path*', destination: `${api}/.well-known/oauth-protected-resource/:path*` },
      ],
    }
  },
  async headers() {
    return [
      { source: '/p/:slug', headers: [{ key: 'Cache-Control', value: 'private, no-store' }] },
      {
        source: '/(.*)',
        headers: [
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          { key: 'X-DNS-Prefetch-Control', value: 'on' },
          { key: 'Strict-Transport-Security', value: 'max-age=63072000; includeSubDomains; preload' },
          { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=(self)' },
          {
            key: 'Content-Security-Policy',
            value: [
              "default-src 'self'",
              `script-src 'self' 'unsafe-inline'${process.env.NODE_ENV === 'development' ? " 'unsafe-eval'" : ''}`,
              "style-src 'self' 'unsafe-inline'",
              "img-src 'self' data: blob: https:",
              "font-src 'self' data:",
              "connect-src 'self' https://*.supabase.co wss://*.supabase.co https://*.stripe.com",
              "frame-ancestors 'none'",
            ].join('; '),
          },
        ],
      },
    ]
  },
};

module.exports = nextConfig;
