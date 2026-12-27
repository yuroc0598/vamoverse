import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const swift = (name: string) => readFileSync(`ios-native/Vamoverse/${name}.swift`, 'utf8')

describe('For names the person, student or not (292)', () => {
  it('the short form keeps the picked person and takes the name from the request it answers', () => {
    const form = swift('SingleLessonScreen')
    expect(form).toContain('private var picked: PickedPlayer? { PlayerPickerModel.chosen(playerId: playerId, students: clients, picked: person) }')
    expect(form).toContain('text: picked?.name ?? (invitePhone.isEmpty')
    expect(form).toMatch(/onPick: \{ pick in\s+playerId = pick\.playerId \?\? ""\s+person = pick/)
    expect(form).toContain('if let pid = initialPlayerId, !pid.isEmpty { playerId = pid; person = asked }')
    expect(form).toContain('session.api.run(.getCoachLessonRequest, JoinRequestInput(requestId: lessonRequestId))')
    expect(form).toContain('lessonRequestId: lessonRequestId, asked: data.3)')
  })

  it('paid hitting keeps the picked person, too', () => {
    const form = swift('OfferingScreens')
    expect(form).toContain('private var hittingPick: PickedPlayer? { PlayerPickerModel.chosen(playerId: form.playerId, students: students, picked: person) }')
    expect(form).toMatch(/form\.playerId = pick\.playerId \?\? ""\s+person = pick/)
  })

  it('the search never offers the own row', () => {
    expect(swift('PlayerPicker')).toContain('PlayerPickerModel.withoutOwn(result.results.map(PickedPlayer.init(result:)), userId: session.account?.userId)')
  })
})
