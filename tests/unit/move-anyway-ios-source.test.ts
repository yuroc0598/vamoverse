import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

const manage = readFileSync('ios-native/Vamoverse/ManageSessionScreen.swift', 'utf8')
const sheet = readFileSync('ios-native/Vamoverse/CoachMoveSheet.swift', 'utf8')
const form = readFileSync('ios-native/Vamoverse/OfferingScreens.swift', 'utf8')

describe('227 Move-anyway resends allowOverlap on the same operation', () => {
  it('server respects the command-scoped booked-overlap override on overlap_booked', () => {
    const overlap = readFileSync('backend/app/domains/schedule/service/overlap.py', 'utf8')
    expect(overlap).toContain('if booked is not None and (choice.get("removeEmpty") or not choice.get("allowOverlap"))')
  })

  it('edit-section clash retry keeps the move flag', () => {
    expect(manage).toContain('retry.allowOverlap = true')
    expect(manage).toContain('Task { await commit(retry, move: move) }')
  })

  it('move sheet retries flag both commits', () => {
    expect(sheet).toContain('allowOverlap: preview.clashes.isEmpty ? nil : true')
    expect(sheet).toContain('result = try await session.api.run(.coachMoveNow, input, idempotencyKey:')
    expect(sheet).toContain('result = try await session.api.run(.createCoachMoveRequest, input, idempotencyKey:')
    expect(sheet).toContain('MoveCoachCopy.movedNowLine(preview: preview)')
    expect(sheet).toContain('MoveCoachCopy.sentLine(preview: preview, total: card.counts.total)')
  })

  it('series form retries resend the same move or update', () => {
    expect(form).toContain('request.allowOverlap = true')
    expect(form).toContain('overlapMove = move')
    expect(form).toContain('if error.reason == "overlap_booked" || error.reason == "clash" {')
    expect(form).toContain('Button(offering == nil ? PickTimeLogic.addAnyway : SessionMoveClash.moveAnyway) { retry(removeEmpty: false) }')
    expect(form.split('send(request, move: overlapMove)')).toHaveLength(4)
  })
})
