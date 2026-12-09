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
        #expect(inbox.contains("if let slug = bookSlug(thread) {"))
        #expect(inbox.contains("Text(ProviderBookEntry.label)"))
        #expect(inbox.contains(".background(EP.white, in: Capsule())"))
        #expect(inbox.contains(".accessibilityIdentifier(\"conversation.book\")"))
        #expect(inbox.contains("navigator.open(.provider(slug: slug), isProvider: session.account?.isProvider ?? false)"))
        #expect(inbox.contains("guard DirectChat.isOneToOne(thread), thread.coach == false,"), "coach is the viewer flag: Book shows for the family viewer, not the coach")
        #expect(inbox.contains("case .provider(let slug)? = peer.profile, ChatProfileTap.isSafeSlug(slug) else { return nil }"))
        #expect(inbox.contains("HStack(spacing: 8) {") && inbox.contains("trailingCluster(thread: conversation.thread, openInvite: openInvite)"), "Book shares the single trailing slot with the menu")
    }

    @Test(.enabled(if: ThreadHeaderBookTests.appSources != nil)) func theComposerSendsWithAFilledTextPill() {
        let inbox = Self.source("InboxScreens.swift")
        #expect(inbox.contains("Text(\"Send\")\n                        .font(.subheadline.weight(.semibold))"))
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
