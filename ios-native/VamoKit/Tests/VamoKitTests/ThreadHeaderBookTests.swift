import Foundation
import Testing
@testable import VamoKit

struct ThreadHeaderBookTests {
    private static let appSources: URL? = {
        var directory = URL(fileURLWithPath: #filePath)
        for _ in 0..<4 { directory.deleteLastPathComponent() }
        let candidate = directory.appendingPathComponent("Vamoverse", isDirectory: true)
        return FileManager.default.fileExists(atPath: candidate.appendingPathComponent("InboxScreens.swift").path) ? candidate : nil
    }()

    private static func source(_ name: String) -> String {
        guard let root = appSources else { return "" }
        return (try? String(contentsOf: root.appendingPathComponent(name), encoding: .utf8)) ?? ""
    }

    @Test(.enabled(if: ThreadHeaderBookTests.appSources != nil)) func theDirectHeaderShowsABookPillForBookableProviderPeers() {
        let inbox = Self.source("InboxScreens.swift")
        #expect(inbox.contains("if thread.pairBlocked != true, let slug = bookSlug(thread) {"), "and never after a block")
        #expect(inbox.contains("Text(ProviderBookEntry.label)"))
        #expect(inbox.contains(".background(EP.white, in: Capsule())"))
        #expect(inbox.contains(".accessibilityIdentifier(\"conversation.book\")"))
        #expect(inbox.contains("navigator.open(.provider(slug: slug), isProvider: session.account?.isProvider ?? false)"))
        #expect(inbox.contains("guard DirectChat.isOneToOne(thread), thread.coach == false,"), "coach is the viewer flag: Book shows for the family viewer, not the coach")
        #expect(inbox.contains("case .provider(let slug)? = peer.profile, ChatProfileTap.isSafeSlug(slug) else { return nil }"))
        #expect(inbox.contains("HStack(spacing: 8) {") && inbox.contains("trailingCluster(thread: conversation.thread)"), "Book shares the single trailing slot with the menu")
        #expect(inbox.contains(".frame(minWidth: 59, minHeight: 42)"), "Book pill is 59 by 42")
    }

    @Test(.enabled(if: ThreadHeaderBookTests.appSources != nil)) func theDirectHeaderChromeMatchesTheMockSizes() {
        let inbox = Self.source("InboxScreens.swift")
        #expect(inbox.contains(".navigationBarBackButtonHidden(true)"), "the system back is replaced by the white circle")
        #expect(inbox.contains("Image(systemName: \"chevron.left\")") && inbox.contains("Button { navigator.pop() }"), "the white circle pops the Navigator stack")
        #expect(inbox.contains("Text(identity.name).font(.system(size: 18, weight: .bold))"), "the peer title is 18pt bold")
        #expect(inbox.contains("peerFace(Avatar(name: name, photoUrl: nil, size: 36), thread: thread, current: current)") && inbox.contains("peerFace(Avatar(name: name, photoUrl: url, size: 36), thread: thread, current: current)"), "the header avatar is 36pt")
        let look = Self.source("ChatLook.swift")
        #expect(look.contains("if ep {\n            if mine { return EP.green }") && look.contains(".foregroundStyle(mine ? (ep ? EP.white : Color.white) : (ep ? EP.ink : "), "outgoing bubbles are green with white text on Emerald Pearl surfaces, incoming ones keep ink")
    }

    @Test(.enabled(if: ThreadHeaderBookTests.appSources != nil)) func theComposerSendsWithAFilledTextPill() {
        let inbox = Self.source("InboxScreens.swift")
        #expect(inbox.contains("Text(\"Send\")\n                        .font(.subheadline.weight(.semibold))"))
        #expect(inbox.contains(".frame(width: 56, height: 44)"), "Send is 56 by 44")
        #expect(inbox.contains(".background(EP.green, in: RoundedRectangle(cornerRadius: 12, style: .continuous))"))
        #expect(!inbox.contains("arrow.up.circle.fill"), "no arrow icon in the thread composer")
    }

    @Test(.enabled(if: ThreadHeaderBookTests.appSources != nil)) func theSearchEntryUsesTheSharedFieldAndPrimaryButton() {
        let screen = Self.source("ChatSearchScreen.swift")
        #expect(screen.contains("Text(ChatSearchCopy.menu).font(.footnote.weight(.medium)).epText(.secondary)"))
        #expect(screen.contains("EPFieldBox(size: .auth, focused: focused) {"))
        #expect(screen.contains("Button(ChatSearchCopy.submit) { focused = false; Task { await search() } }\n                    .buttonStyle(EPButtonStyle(role: .primary))"))
    }

    @Test(.enabled(if: ThreadHeaderBookTests.appSources != nil)) func theHeaderAvatarAndTitleOpenDetailsWhenThereIsNoProfileDestination() {
        let inbox = Self.source("InboxScreens.swift")
        #expect(inbox.contains("Button { showSettings = true } label: {\n                picture.frame(minWidth: 44, minHeight: 44).accessibilityHidden(true)\n            }"))
        #expect(inbox.contains(".accessibilityIdentifier(\"conversation.details\")"))
    }
}
