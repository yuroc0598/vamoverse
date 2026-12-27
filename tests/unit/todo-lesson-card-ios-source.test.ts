import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

const lessons = readFileSync('ios-native/Vamoverse/LessonCardViews.swift', 'utf8')
const kit = readFileSync('ios-native/VamoKit/Sources/VamoKit/LessonCard.swift', 'utf8')
const inbox = readFileSync('ios-native/Vamoverse/InboxScreens.swift', 'utf8')
const todo = readFileSync('ios-native/Vamoverse/TodoThreadScreen.swift', 'utf8')

describe('iOS lesson request cards (291)', () => {
  it('shows the card in Chat for the family side, left for the coach', () => {
    expect(inbox).toContain('message.lessonRequestCard != nil')
    expect(inbox).toContain('LessonCardView(card: card, viewerIsCoach: !own')
  })

  it('routes Pick a time to a new lesson and decline through the question', () => {
    expect(lessons).toContain('navigator.open(.newLesson(player: card.player.playerId, kind: card.kind == "hitting" ? "hitting" : "private", request: card.requestId)')
    expect(lessons).toContain('LessonCardShown.declineQuestion(card: current)')
    expect(kit).toContain('.removeLessonRequest')
    expect(kit).toContain('.takeBackLessonRequest')
  })

  it('shows the To do line with a photo and a grey level label', () => {
    expect(todo).toContain('TodoLessonRow(item: item, lesson: lesson')
    expect(lessons).toContain('TodoTagLabel(text: level, itemId: item.id, grey: true)')
  })
})
