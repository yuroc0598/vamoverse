export const SHARE_PAGE_COPY = {
  title: 'Share',
  qr: 'QR code for my page',
  link: 'Page link',
  copy: 'Copy link',
  textInvite: 'Text invite',
  qrCode: 'QR code',
  back: 'Back',
  copied: 'Link copied.',
  selected: 'Link selected. Copy it from the field.',
  share: 'Share',
  scanToFollow: 'Scan to follow me',
  sendByText: 'Send by text',
  savePicture: 'Save picture',
  scanACode: 'Scan a code',
  savePictureNote: 'Right-click the picture to save it.',
  textInviteBody: 'They get a link to your profile. Anybody without an account can join from there.',
  scanTitle: 'Scan a code',
  scanHint: 'Paste a code or link from somebody’s card.',
  scanPlaceholder: 'Code or link',
  open: 'Open',
  notJoinedYet: 'Not joined yet',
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
