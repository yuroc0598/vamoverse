import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

const web = readFileSync('src/app/(public)/b/[id]/cancel-with-quote.tsx', 'utf8')
const phone = readFileSync('ios-native/Vamoverse/MoveStatusScreen.swift', 'utf8')
const PHONE_SERIES = phone.slice(phone.indexOf('        if series {\n'), phone.indexOf('} else if picked == nil && live.players.count > 1 {'))
const WEB_SERIES = web.slice(web.indexOf('  if (seriesAsk && cancelAll) {'), web.indexOf('  if (!open) {'))

describe('Cancel all confirms the sentence that stands above the button', () => {
  it('sends the version that came with that sentence', () => {
    expect(web).toContain('version: body.allInSeries ? initial.version : quote.version')
    expect(phone).toContain('version: allInSeries ? quote.version : (one ?? live).version')
    expect(web.match(/<CancelWithQuote|cancelBookingPlayers, \{/g)).toHaveLength(1)
  })

  it('says that something changed, in both apps', () => {
    expect(WEB_SERIES.indexOf('{cancelAll.confirm}')).toBeGreaterThan(-1)
    expect(WEB_SERIES).toContain('{changed && <WhatChangedBox line={changed} />}')
    expect(PHONE_SERIES.indexOf('Text(cancelAll?.confirm ?? "")')).toBeGreaterThan(-1)
    expect(PHONE_SERIES).toContain('if let whatChanged { MoveWhatChangedBox(')
  })
})
