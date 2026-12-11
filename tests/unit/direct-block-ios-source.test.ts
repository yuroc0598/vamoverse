import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

const inbox = readFileSync('ios-native/Vamoverse/InboxScreens.swift', 'utf8')
const gate = readFileSync('ios-native/VamoKit/Sources/VamoKit/DirectActionGate.swift', 'utf8')

describe("1:1 Settings Block opens its confirm and binds the block command (release 6.5 #246)", () => {
  it('keeps the Block row tappable on an invalid action context, says so out loud, and revalidates instead of dying silently', () => {
    expect(inbox).toContain('private var contextValid: Bool { DirectActionGate.contextValid(userId: liveContext().userId) }')
    expect(inbox).toContain('.disabled(machine.activeID != nil || actions.busy)')
    expect(inbox.match(/\.disabled\(machine\.activeID != nil \|\| actions\.busy \|\| !contextValid\)/g)).toHaveLength(1)
    expect(inbox).toContain('case .none:\n            toasts.warn("That didn’t go through — please try again.")\n            Task { await session.reload() }')
    expect(inbox).not.toContain('if available.contains(action) && !contextValid {')
    expect(inbox).toContain('.task(id: contextValid) { if !contextValid { await session.reload() } }')
    expect(inbox).toContain('if !contextValid {\n            Task { await session.reload() }\n            return\n        }')
    expect(gate).toContain('public static func contextValid(userId: String?) -> Bool')
  })

  it('attaches the Block confirm dialog to the pushed Settings list, not a sheet', () => {
    expect(inbox).toContain('.navigationDestination(isPresented: $showSettings)')
    expect(inbox).toContain('DirectSettingsScreen(threadId: threadId, thread: conversation.thread, mute: $muteState)')
    expect(inbox).toContain('.alert(asking.flatMap { DirectActionCopy.title($0, name: confirmName) } ?? ""')
    expect(inbox).toContain('chatBody.chatScreen()\n        }\n        .alert(asking.flatMap')
  })

  it('binds dialog confirm to the block command with the confirming toast', () => {
    expect(inbox).toContain('Button(asking.map(DirectActionCopy.label) ?? "", role: .destructive) { answer(true) }')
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

  it('shows the family-side mock copy on the person Block dialog (246b)', () => {
    const actions = readFileSync('ios-native/VamoKit/Sources/VamoKit/DirectActions.swift', 'utf8')
    expect(actions).toContain('private static let personConsequence = "They can’t message me, book with me or join my groups."')
    expect(actions).toContain('case (.block, .person): personConsequence')
    expect(actions).toContain('case (.report, .person): "This sends a report and blocks \\(name). \\(personConsequence)"')
  })
})
