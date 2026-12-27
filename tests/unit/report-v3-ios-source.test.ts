import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// Report v3 report flow (client): reasons -> select-messages (evidence)
// -> EPConfirmCard confirm -> 'Report sent.' toast -> reporter settled
// states. Fail-closed: capability off/unset renders the exact 6.5 flow.
const inbox = readFileSync(new URL('../../ios-native/Vamoverse/InboxScreens.swift', import.meta.url), 'utf8');
const kit = (p: string) => readFileSync(new URL(`../../ios-native/VamoKit/Sources/VamoKit/${p}`, import.meta.url), 'utf8');

describe('report v3 capability gate', () => {
  it('adds reportV3 fail-closed through the central guard', () => {
    expect(kit('Capabilities.swift')).toContain('public var reportV3: Bool')
    expect(kit('Capabilities.swift')).toContain('case reportV3')
    expect(kit('Capabilities.swift')).toContain("reportV3 = (try? c?.decodeIfPresent(Bool.self, forKey: .reportV3)) ?? false")
  });
  it('keeps the 6.5 flow when the flag is off', () => {
    expect(inbox).toContain('if messages.isEmpty || !capabilities.enabled(.reportV3) { pending = reason } else { selecting = reason }')
    expect(inbox).toContain('message: DirectActionCopy.message(.report, name: peerFirst, role: .person) ?? "We’ll take a look."')
    expect(inbox).toContain('reason: reportReason?.rawValue')
  });
});

describe('report v3 evidence model', () => {
  it('sends wire reason values with 1..20 evidence ids', () => {
    expect(kit('DirectActions.swift')).toContain('public let evidenceMessageIds: [String]?')
    expect(kit('DirectActions.swift')).toContain('case .other: return "other"')
    expect(inbox).toContain('reason: reportReason?.wireValue, evidenceMessageIds:')
    expect(inbox).toContain('Array(reportEvidence.prefix(20))')
  });
  it('carries pairBlocked on the reporter thread view', () => {
    expect(kit('PlayerModels.swift')).toContain('public let pairBlocked: Bool?')
    expect(kit('PlayerModels.swift')).toContain('pairBlocked: pairBlocked ?? known.pairBlocked')
  });
});

describe('report v3 select-messages screen', () => {
  it('routes reason taps to the select screen under v3', () => {
    expect(inbox).toContain('ReportSelectMessagesScreen(reason: reason, messages: messages, peerFirst: peerFirst, peerName: peerName, initial: initial)')
    expect(inbox).toContain('subtitle: "\\(peerName) · \\(reason.rawValue)"')
  });
  it('offers any non-system message with a 20 cap and peer-gated Send', () => {
    expect(inbox).toContain('messages.filter { $0.kind != "system" && $0.updateAction == nil && $0.secondAction == nil }')
    expect(inbox).toContain('private var peerPicked: Int')
    expect(inbox).toContain('private var ready: Bool { peerPicked >= 1 }')
    expect(inbox).toContain('private var full: Bool { picked.count >= 20 }')
    expect(inbox).toContain('.disabled(full && !on)')
    expect(inbox).toContain('.disabled(!ready)')
    expect(inbox).toContain('title: "Select messages"')
    expect(inbox).toContain('Select the messages to include in your report.')
    expect(inbox).toContain('Select at least one message from \\(peerFirst).')
    expect(inbox).toContain('20 is the most you can include')
    expect(inbox).toContain('Text(message.mine ? "You" : message.senderName)')
    expect(inbox).toContain('ChatMessageTime.text(message.createdAt')
    expect(inbox).toContain('.frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)')
  });
  it('confirms through the shared EPConfirmCard with the pairwise copy', () => {
    expect(inbox).toContain('EPConfirmCard(')
    expect(inbox).toContain('title: "Send report?"')
    expect(inbox).toContain('cardId: "direct.reportV3.card"')
    expect(inbox).toContain('You and \\(peerFirst) won’t be able to message, book or invite each other. We’ll review your report.')
  });
});

describe('report v3 settled states', () => {
  it('restricts the reporter thread and offers Unblock in Settings', () => {
    expect(kit('DirectChat.swift')).toContain('"You reported \\(thread.title). You can\'t message, book or invite each other."')
    expect(kit('DirectChat.swift')).toContain('if thread.pairBlocked == true { out.append(.unblock) }')
  });
  it('shows the blocked side the neutral line with a disabled composer (report and plain block identical)', () => {
    expect(inbox).toContain('conversation.thread.iBlocked != true && conversation.thread.pairBlocked != true')
    expect(inbox).toContain('.accessibilityIdentifier("conversation.reportedMessage")')
    expect(inbox).toContain('TextField("Message", text: .constant(""))')
    expect(inbox).toContain('.disabled(true)')
  });
  it('hides the 1:1 thread header Book when pair-blocked (Invite lives in composer)', () => {
    expect(inbox).toContain('if thread.pairBlocked != true, let slug = bookSlug(thread)')
    expect(inbox).not.toContain('if thread.pairBlocked != true, bookSlug(thread) == nil')
  });
});

describe('report sent toast fires only on success', () => {
  it('toasts after the awaited messagesReport result, errors otherwise', () => {
    const send = inbox.indexOf('session.api.run(.reportThread');
    const toast = inbox.indexOf('toasts.success(DirectActionCopy.done(dispatch.action))');
    expect(send).toBeGreaterThan(-1)
    expect(toast).toBeGreaterThan(send)
    const tail = inbox.slice(toast);
    expect(tail).toContain('} catch {')
    expect(tail).toContain('toasts.error(error)')
  });
});

describe('block/unblock in the chat and request reporting (152/79)', () => {
  it('offers Unblock under the line for the blocker and asks the Settings question', () => {
    expect(inbox).toContain('if DirectChat.isOneToOne(conversation.thread), conversation.thread.iBlocked == true {')
    expect(inbox).toContain('.accessibilityIdentifier("conversation.unblock")')
    expect(inbox).toContain('cardId: "conversation.unblock.card"')
    expect(inbox).toContain('actionTone: .confirm')
    expect(inbox).toContain('try await session.api.run(.unblockThread, ThreadIdInput(threadId: threadId))')
    expect(inbox).toContain('actionTone: asking == .unblock ? .confirm : .destructive')
  });
  it('reports a request with reasons only, then opens Chat with Report sent', () => {
    expect(inbox).toContain('.accessibilityIdentifier("request.report")')
    expect(inbox).toContain('ReportReasonScreen(messages: [], peerFirst: DirectActionCopy.firstName(request.person.name), peerName: request.person.name)')
    expect(inbox).toContain('.reportConnection, ConnectionReportInput(requestId: requestId')
    expect(inbox).toContain('navigator.popToRootTab(.chat)')
  });
  it('says Cancel on the report question and Back everywhere else', () => {
    expect(inbox).toContain('backLabel: DirectActionCopy.cancel')
    expect(inbox).toContain('var backLabel = "Back"')
  });
});
