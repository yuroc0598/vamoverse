import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

const inbox = readFileSync('ios-native/Vamoverse/InboxScreens.swift', 'utf8')
const invitations = readFileSync('ios-native/Vamoverse/InvitationsScreen.swift', 'utf8')
const connections = readFileSync('ios-native/VamoKit/Sources/VamoKit/Connections.swift', 'utf8')
const chatList = readFileSync('ios-native/VamoKit/Sources/VamoKit/ChatList.swift', 'utf8')

describe('iOS chat invitations (6.3): the Requests card is gone, invitations live behind the + menu', () => {
  it('the chat list no longer renders the Requests card', () => {
    expect(inbox).not.toContain('requestsRow(data.requests)')
    expect(inbox).not.toContain('private func requestsRow')
    expect(inbox).not.toContain('"chat.requests"')
  })

  it('the + menu gains Invitations with a red dot on the button and the item only when pending', () => {
    expect(inbox).toContain('case .invitations: beginInvitations()')
    expect(inbox).toContain('.navigationDestination(isPresented: $showInvitations)')
    expect(inbox).toContain('InvitationsScreen(model: invitations, onBack: { showInvitations = false })')
    expect(inbox).toContain('Circle().fill(SagePaint.destructive).frame(width: 10, height: 10)')
    expect(inbox).toContain('.overlay(Circle().stroke(.white, lineWidth: 2))')
    expect(inbox).toContain('Circle().fill(SagePaint.destructive).frame(width: 9, height: 9)')
    expect(inbox).toContain('Button { plusOpen = true }')
    expect(inbox).toContain('.popover(isPresented: $plusOpen, attachmentAnchor: .point(.bottom), arrowEdge: .top)')
    expect(inbox).toContain('controlsTopPadding: 10')
    expect(inbox).toContain('.presentationCompactAdaptation(.popover)')
    expect(inbox).toContain('ForEach(ChatPlusItem.items(), id: \\.label)')
    expect(inbox).toContain('case .newMessage: showNewMessage = true')
    expect(inbox).toContain('case .newGroup: showNewGroup = true')
    expect(inbox).toContain('NavigationLink(value: AppLink.conversation(id: thread.id))')
    expect(inbox).toContain('PlayerPickerModel.personSubtitle(area: contact.area, ntrp: contact.ntrp, roleLabel: contact.roleLabel)')
    expect(inbox).toContain('.frame(height: 44)')
    expect(inbox).toContain('.listRowInsets(EdgeInsets(top: 0, leading: 16, bottom: 0, trailing: 16))')
    expect(inbox).toContain('.listRowSeparatorTint(EP.line)')
    expect(inbox).toContain('InvitationsScreen(model: invitations, onBack: { showInvitations = false })')
    expect(inbox).toContain('NewMessageScreen(onBack: { showNewMessage = false })')
  })

  it('the Invitations screen lists pending and past with swipe-to-delete and the mock empty state', () => {
    expect(invitations).toContain('EPPageHeader(title: InvitationsCopy.title, back: { if let onBack { onBack() } else { navigator.pop() } })')
    expect(invitations).toContain('InvitationsSectionHeader(title: InvitationsCopy.pending)')
    expect(invitations).toContain('InvitationsSectionHeader(title: InvitationsCopy.past)')
    expect(invitations).toContain('title.uppercased()')
    expect(invitations).toContain('.chatRequestButton(primary: false).frame(minWidth: 81).frame(minHeight: 44)')
    expect(invitations).toContain('.chatRequestButton(primary: true).frame(minWidth: 78).frame(minHeight: 44)')
    expect(invitations).toContain('Text(RequestsCopy.accept).lineLimit(1).fixedSize(horizontal: true, vertical: false)')
    expect(invitations).toContain('Text(RequestsCopy.decline).lineLimit(1).fixedSize(horizontal: true, vertical: false)')
    expect(invitations).toContain('.opacity(offset == 0 ? 0 : 1)')
    expect(invitations).toContain('HStack(spacing: 24)')
    expect(invitations).toContain('.background(SagePaint.destructive)')
    expect(invitations).toContain('Text(InvitationsCopy.noPending)')
    expect(invitations).toContain('"invitations.empty"')
    expect(invitations).toContain('"invitations.past.\\(invitation.requestId)"')
    expect(invitations).toContain('model.hide(invitation.requestId, session: session, toasts: toasts)')
    expect(invitations).toContain('model.hide(request.requestId, session: session, toasts: toasts)')
    expect(invitations).toContain('InvitationSwipeRow(deleteId: "invitations.delete.\\(request.requestId)")')
    expect(invitations).toContain('.frame(width: InvitationDeleteMetrics.width, height: InvitationDeleteMetrics.height)')
    expect(invitations).not.toContain('.swipeActions(edge: .trailing, allowsFullSwipe: false)')
    expect(invitations).toContain('RequestDetailScreen(model: model, requestId: id)')
    expect(invitations).toContain('model.answer(.accept, request.requestId, session: session, toasts: toasts)')
    expect(invitations).toContain('model.answer(.decline, request.requestId, session: session, toasts: toasts)')
  })

  it('the thread toolbar hides the iOS 26 shared glass on both clusters and the To do row keeps its divider', () => {
    expect(inbox).toContain('@ToolbarContentBuilder')
    expect(inbox).toContain('private func trailingCluster(thread: Conversation.Thread, openInvite: (() -> Void)?) -> some ToolbarContent')
    expect(inbox).toContain('ToolbarItem(placement: .topBarTrailing) { clusterRow(thread: thread, openInvite: openInvite) }')
    expect(inbox).toContain('.listRowSeparator(.visible, edges: .bottom)')
  })

  it('the hide command is a per-user delete that toasts and reloads, leaving answer behavior intact', () => {
    expect(inbox).toContain('func hide(_ id: String, session: SessionStore, toasts: Toasts)')
    expect(inbox).toContain('api.run(.connectionsHideInvitation, ConnectionRequestInput(requestId: id))')
    expect(inbox).toContain('toasts.success(InvitationsCopy.deleted)')
    expect(connections).toContain('public static var connectionsHideInvitation: Self { .init("connections.hideInvitation") }')
    expect(connections).toContain('public static let deleted = "Deleted."')
    expect(connections).toContain('public mutating func removeInvitation(_ id: String)')
    expect(chatList).toContain('case invitations')
    expect(chatList).toContain('public let past: [Past]')
  })

  it('the 15/113 Book pill holds its width inside the compressed toolbar cluster', () => {
    expect(inbox).toContain('Text(ProviderBookEntry.label)')
    expect(inbox).toContain('.frame(minWidth: 61, minHeight: 42)')
    expect(inbox).toContain('.fixedSize(horizontal: true, vertical: true)')
    expect(inbox).toContain('accessibilityIdentifier("conversation.book")')
  })

  it('the 11/168 + button holds a fixed 43 circle inside the header row', () => {
    expect(inbox).toContain('EPHeaderCircleFace(systemName: "plus").frame(width: 43, height: 43)')
    expect(inbox).toContain('.fixedSize(horizontal: true, vertical: true)')
    expect(inbox).toContain('accessibilityIdentifier("chat.plus")')
  })
})
