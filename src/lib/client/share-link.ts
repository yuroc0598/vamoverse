export const SHARE_PAGE_COPY = {
  title: 'Share my page',
  qr: 'QR code for my page',
  link: 'Page link',
  copy: 'Copy link',
  textInvite: 'Text invite',
  qrCode: 'QR code',
  back: 'Back',
  copied: 'Link copied.',
  selected: 'Link selected. Copy it from the field.',
  share: 'Share',
} as const

export type CopyOutcome = 'copied' | 'selected'

export async function copyShareLink(url: string, clipboard: Pick<Clipboard, 'writeText'> | undefined, select: () => void): Promise<CopyOutcome> {
  try {
    if (!clipboard) throw new Error('clipboard unavailable')
    await clipboard.writeText(url)
    return 'copied'
  } catch {
    select()
    return 'selected'
  }
}
