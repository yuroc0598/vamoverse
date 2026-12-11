export function appVersion(): { version: string; build: string; commit: string } {
  return {
    version: process.env.NEXT_PUBLIC_VAMO_VERSION ?? '6.5',
    build: process.env.NEXT_PUBLIC_VAMO_BUILD ?? 'dev',
    commit: process.env.NEXT_PUBLIC_VAMO_COMMIT ?? 'dev',
  }
}

export function appVersionFooter(): string {
  const v = appVersion()
  return `Vamoverse ${v.version} (build ${v.build}) · ${v.commit}`
}
