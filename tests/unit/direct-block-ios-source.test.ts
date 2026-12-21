import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

const inbox = readFileSync('ios-native/Vamoverse/InboxScreens.swift', 'utf8')
const gate = readFileSync('ios-native/VamoKit/Sources/VamoKit/DirectActionGate.swift', 'utf8')
const button = readFileSync('ios-native/Vamoverse/SwitchButton.swift', 'utf8')

describe("1:1 Settings clean room (release 6.5 #246/246b)", () => {
  it('keeps the Block row tappable on an invalid action context, says so out loud, and revalidates instead of dying silently', () => {
    expect(inbox).toContain('private var contextValid: Bool { DirectActionGate.contextValid(userId: liveContext().userId) }')
    expect(inbox).toContain('guard !muteFlip.busy, !actions.busy || (actions.confirming != nil && asking == nil) else { return }')
    expect(inbox).toContain('case .none:\n            toasts.warn("That didn’t go through — please try again.")\n            Task { await session.reload() }')
    expect(inbox).toContain('.task(id: contextValid) { if !contextValid { await session.reload() } }')
    expect(inbox).toContain('if !contextValid {\n            Task { await session.reload() }\n            return\n        }')
    expect(gate).toContain('public static func contextValid(userId: String?) -> Bool')
  })

  it('renders Settings title + name, icon rows and switch buttons with no Toggle and no wrappers', () => {
    const start = inbox.indexOf('private struct DirectSettingsScreen: View')
    const screen = inbox.slice(start, inbox.indexOf('private struct ', start + 1))
    expect(screen).toContain('EPPageHeader(title: GroupChatCopy.settings, back: { dismiss() }, subtitle: confirmName, titleSize: 28, titleWeight: .bold)')
    expect(screen).not.toContain('ToolbarItem(placement: .principal)')
    expect(screen).toContain('Image(systemName: muted ? "bell.slash.fill" : "bell")')
    expect(screen).toContain('Image(systemName: action == .report ? "flag" : "slash.circle")')
    expect(screen).toContain('.buttonStyle(.borderless)')
    expect(screen).toContain('SwitchButton(on: muteFlip.shown, action:')
    expect(screen).toContain('.toolbar(.hidden, for: .navigationBar)')
    expect(screen).not.toContain('Toggle("Mute"')
    expect(screen).not.toContain('Toggle(GroupChatCopy.showName')
    expect(screen).not.toContain('.chatScreen()')

    expect(screen).toContain('.disabled(pinWant != nil)')
    expect(screen.split('.disabled(pinWant != nil)').join('')).not.toContain('.disabled(')
    expect(screen).not.toContain('direct.settings.search')
    expect(screen).not.toContain('direct.settings.profile')
    expect(button).toContain('struct SwitchButton: View')
    expect(button).toContain('.buttonStyle(.borderless)')
  })

  it('confirms Block/Unblock/Report with a centred stacked card carrying action + Back', () => {
    expect(inbox).toContain('struct EPConfirmCard: View')
    expect(inbox).toContain('.clipShape(RoundedRectangle(cornerRadius: 14))')
    expect(inbox).toContain('Button { onBack() } label: {')
    const start = inbox.indexOf('private struct DirectSettingsScreen: View')
    const screen = inbox.slice(start, inbox.indexOf('private struct ', start + 1))
    expect(screen).toContain('EPConfirmCard(')
    expect(screen).toContain('cardId: "direct.confirm.card"')
    expect(screen).toContain('goId: "direct.confirm.go"')
    expect(screen).toContain('backId: "direct.confirm.back"')
    expect(screen).toContain('onBack: { reportReason = nil; answer(false) }')
    expect(screen).not.toContain('.alert(asking')
    expect(screen).not.toContain('.confirmationDialog(asking')
  })

  it('presents Send report? over the reasons list: Back stays, Report sends and pops', () => {
    expect(inbox).toContain('struct ReportReasonScreen: View')
    expect(inbox).toContain('.navigationDestination(isPresented: $reportPush)')
    expect(inbox).toContain('if wanted == .report { reportPush = true } else { asking = wanted }')
    expect(inbox).toContain('@State private var pending: DirectReportReason?')
    expect(inbox).toContain('.alert("Send report?", isPresented: Binding(get: { pending != nil }, set: { if !$0 { pending = nil } }))')
    expect(inbox).toContain('Button("Back", role: .cancel) { pending = nil }')
    expect(inbox).toContain('reportReason = reason')
    expect(inbox).toContain('reportPush = false')
    expect(inbox).toContain('if actions.confirming == nil {')
    expect(inbox).toContain('_ = actions.tap(.report, available: available, context: liveContext())')
    expect(inbox).toContain('_ = actions.confirm(true, available: available, current: liveContext())')
    expect(inbox).toContain('_ = try await session.api.run(.messagesReport, ThreadActionInput(threadId: threadId, reason: reportReason?.rawValue))')
    expect(inbox).toContain('toasts.success(DirectActionCopy.done(dispatch.action))')
    expect(inbox).not.toContain('reportArmed')
    expect(inbox).not.toContain('try? await Task.sleep(for: .milliseconds(400))')
    expect(inbox).not.toContain('muteLocal')
    expect(inbox).toContain('EPPageHeader(title: DirectActionCopy.label(.report), back: { dismiss() }, titleSize: 28, titleWeight: .bold)')
    expect(inbox).toContain('.accessibilityIdentifier("direct.report.reasons")')
  })

  it('binds dialog confirm to the block command with the confirming toast', () => {
    expect(inbox).toContain('actionLabel: DirectActionCopy.label(asking)')
    expect(inbox).toContain('onAction: { answer(true) }')
    expect(inbox).toContain('case .block: _ = try await session.api.run(.messagesBlock, ThreadActionInput(threadId: threadId))')
    expect(inbox).toContain('toasts.success(DirectActionCopy.done(dispatch.action))')
  })

  it('merges list-shaped refreshes over the read thread so Block survives (246b)', () => {
    const models = readFileSync('ios-native/VamoKit/Sources/VamoKit/PlayerModels.swift', 'utf8')
    expect(models).toContain('public func keepingCapabilities(of known: Thread?) -> Thread')
    expect(models).toContain('canBlock: canBlock ?? known.canBlock, iBlocked: iBlocked ?? known.iBlocked')
    expect(models).toContain('peer: peer ?? known.peer')
    expect(inbox).toContain('fresh.thread.keepingCapabilities(of: conversation?.thread)')
  })

  it('uses the single mock copy variant in every direction', () => {
    const actions = readFileSync('ios-native/VamoKit/Sources/VamoKit/DirectActions.swift', 'utf8')
    expect(actions).toContain('case (.block, _): "Neither of you can message, book or invite the other. Payments for upcoming confirmed lessons may go into review. Unblocking in Chat settings won\'t end a review."')
    expect(actions).toContain('case (.report, _): "We’ll take a look."')
    expect(actions).toContain('case (.unblock, _): "You’ll be able to message, book and invite each other again."')
    expect(actions).toContain('case .report: "Report sent."')
    expect(actions).not.toContain('They can’t message me, book with me or join my groups.')
  })
})
