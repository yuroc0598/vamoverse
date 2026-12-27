import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

const views = readFileSync('ios-native/Vamoverse/InviteCardViews.swift', 'utf8')
const inbox = readFileSync('ios-native/Vamoverse/InboxScreens.swift', 'utf8')
const thread = readFileSync('ios-native/Vamoverse/TodoThreadScreen.swift', 'utf8')

describe('iOS invite card in Chat (16, 127, 138)', () => {
  it('messages with a card render it, others keep the legacy bubble', () => {
    expect(inbox).toContain('message.inviteCard != nil { inviteCardBubble(message, threadKind: threadKind) }')
    expect(inbox).toContain('InviteCardView(card: card, viewerIsCoach: own, otherName: peer')
  })

  it('the card side follows the viewer and the view syncs answered cards', () => {
    expect(views).toContain('viewerIsCoach: viewerIsCoach')
    expect(inbox).toContain('CardSide.inviteViewerIsCoach(card: $0')
    expect(views).toContain('.onChange(of: card)')
  })

  it('accept routes method_required to the booking page', () => {
    expect(views).toContain('.bookingPage(let bookingId)')
    expect(views).toContain("navigator.open(.booking(id: bookingId, token: nil)")
  })

  it('decline and cancel ask in the app question box with Back and Keep', () => {
    expect(views).toContain('MoveQuestionBox(title: declineTitle')
    expect(views).toContain('MoveQuestionBox(title: cancelTitle')
    expect(views).toContain('MoveBoxButton(title: "Back", style: .green)')
    expect(views).toContain('MoveBoxButton(title: "Keep invite", style: .green)')
    expect(views).toContain('MoveBoxButton(title: "Decline", style: .red)')
    expect(views).not.toContain('.alert(declineTitle')
    expect(views).not.toContain('.alert(cancelTitle')
  })

  it('the card has a kind border, separators, aligned price and stacked answers', () => {
    expect(views).toContain('strokeBorder(InvitePaint.bandFill(kind: current.kind)')
    expect(views).toContain('person.2.fill')
    expect(views).toContain('stacked: true')
    expect(views).toContain('Divider()')
  })

  it('for a child the parent answers and the cancel names both', () => {
    expect(views).toContain('let parent = InviteCardFormat.first(otherName')
  })
})

describe('iOS invite line in To do (16, 127)', () => {
  it('invite items with a card render the line with amount and buttons', () => {
    expect(thread).toContain('item.kind == "invite"')
    expect(thread).toContain('TodoInviteRow(item:')
    expect(views).toContain('Answer by \\(')
    expect(views).toContain('todo.\\(item.kind).\\(button.id)')
  })
})
