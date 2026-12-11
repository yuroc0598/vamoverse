import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

const inbox = readFileSync('ios-native/Vamoverse/InboxScreens.swift', 'utf8')
const gate = readFileSync('ios-native/VamoKit/Sources/VamoKit/DirectActionGate.swift', 'utf8')

describe("1:1 Settings Block opens its confirm and binds the block command (release 6.5 #246)", () => {
  it('never leaves the Block row enabled on an invalid action context, and revalidates instead of dying silently', () => {
    expect(inbox).toContain('private var contextValid: Bool { DirectActionGate.contextValid(userId: liveContext().userId) }')
    expect(inbox).toContain('.disabled(machine.activeID != nil || actions.busy || !contextValid)')
    expect(inbox).toContain('if available.contains(action) && !contextValid {')
    expect(inbox).toContain('Task { await session.reload() }')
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
})
