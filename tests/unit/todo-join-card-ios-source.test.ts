import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

const views = readFileSync('ios-native/Vamoverse/JoinCardViews.swift', 'utf8')
const inbox = readFileSync('ios-native/Vamoverse/InboxScreens.swift', 'utf8')
const thread = readFileSync('ios-native/Vamoverse/TodoThreadScreen.swift', 'utf8')
const kit = readFileSync('ios-native/VamoKit/Sources/VamoKit/JoinCard.swift', 'utf8')

describe('iOS join request card in Chat (21)', () => {
  it('messages with a join card render it, with the family owning its side', () => {
    expect(inbox).toContain('message.joinCard != nil { joinBubble(message, threadKind: threadKind) }')
    expect(inbox).toContain('CardSide.joinViewerIsCoach(card: $0')
    expect(views).toContain('.onChange(of: card)')
  })

  it('request cards stand on the asker side with the peer face', () => {
    expect(inbox).toContain('if !own { cardAskerFace() }')
    expect(inbox).toContain('ChatPeerHeader.face(thread, loaded: loadedContext, current: currentContext())')
  })

  it('a full class asks before going over the limit, decline asks too', () => {
    expect(views).toContain('(current.klass.spotsLeft ?? 0) <= 0')
    expect(views).toContain('MoveQuestionBox(title: question.title')
    expect(kit).toContain('Let \\(who) in anyway?')
    expect(kit).toContain('Decline \\(who)')
  })

  it('a child is named and the parent is told', () => {
    expect(inbox).toContain('otherName: peerFirstName')
    expect(kit).toContain('toldName(card:')
    expect(kit).toContain('childName(card:')
  })

  it('changed rows cross the old value and chip the new one', () => {
    expect(views).toContain('strikethrough(true, color: EP.red)')
    expect(views).toContain('JoinPaint.newChip')
  })
})

describe('iOS join request line in To do (21)', () => {
  it('join items render the line with tags and side buttons', () => {
    expect(thread).toContain('let join = item.join')
    expect(thread).toContain('TodoJoinRow(item:')
    expect(views).toContain('wants to join')
    expect(views).toContain('TodoTagLabel(text:')
  })

  it('the family reviews or takes back, the coach answers inline', () => {
    expect(kit).toContain('label: "Take it back"')
    expect(views).toContain('TodoLinePaint.iPaidFill')
    expect(views).toContain('openSession(current')
  })
})
