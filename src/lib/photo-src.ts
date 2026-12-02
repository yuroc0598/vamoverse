const PHOTO_PATH = /^\/api\/photos\/pho_[0-9a-f]{32}$/

export function photoSrc(url: string | null | undefined): string | null {
  return url && PHOTO_PATH.test(url) ? url : null
}
