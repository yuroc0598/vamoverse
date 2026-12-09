import Foundation
import Testing
@testable import VamoKit

struct SettingsPrivacyLayoutTests {
    private static let appSources: URL? = {
        var directory = URL(fileURLWithPath: #filePath)
        for _ in 0..<4 { directory.deleteLastPathComponent() }
        let candidate = directory.appendingPathComponent("Vamoverse", isDirectory: true)
        return FileManager.default.fileExists(atPath: candidate.appendingPathComponent("MeScreen.swift").path) ? candidate : nil
    }()

    private static func source(_ name: String) -> String {
        guard let root = appSources else { return "" }
        return (try? String(contentsOf: root.appendingPathComponent(name), encoding: .utf8)) ?? ""
    }

    private static func section(of text: String, from start: String, to end: String) -> String {
        guard let from = text.range(of: start), let to = text.range(of: end, range: from.upperBound..<text.endIndex) else { return "" }
        return String(text[from.lowerBound..<to.lowerBound])
    }

    @Test(.enabled(if: SettingsPrivacyLayoutTests.appSources != nil)) func theSettingsListOrdersTopAccountWithThePrivacyLinkGeneralHelpSignOutDelete() throws {
        let me = Self.source("MeScreen.swift")
        let content = Self.section(of: me, from: "private struct SettingsContent: View {", to: "struct PrivacyScreen: View {")
        #expect(!content.isEmpty)
        let marks = ["EPCardRows(rows: topRows.map", "EPCardHeading(title: \"Account\", first: topRows.isEmpty)", "EPCardRows(rows: accountRows)", "EPCardHeading(title: \"General\")", "EPCardRows(rows: generalRows)", "EPCardHeading(title: \"Help\")", "EPCardRows(rows: helpRows)", "EPCardRows(rows: actionRows)"]
        var positions: [String.Index] = []
        for mark in marks { positions.append(try #require(content.range(of: mark), "\(mark)").lowerBound) }
        #expect(positions == positions.sorted())
        #expect(try #require(content.range(of: "SettingsNavRow(link: .accountSecurity")).lowerBound < (try #require(content.range(of: "SettingsNavRow(link: .accountPrivacy")).lowerBound), "Password opens before Privacy")
        #expect(!content.contains("Section(\"Privacy\")"), "Privacy is a link to its own page now")
        #expect(content.contains("if !topRows.isEmpty {"))
    }

    @Test(.enabled(if: SettingsPrivacyLayoutTests.appSources != nil)) func theFindRowIsRenderedOnlyOnThePrivacyPageWithTheSameConstructionAndGeneralKeepsItsOtherContents() throws {
        let me = Self.source("MeScreen.swift")
        let content = Self.section(of: me, from: "private struct SettingsContent: View {", to: "struct PrivacyScreen: View {")
        let privacy = Self.section(of: me, from: "private struct PrivacyContent: View {", to: "private struct SettingsLink: View {")
        let general = Self.section(of: content, from: "private var generalRows: [AnyView] {", to: "private var helpRows: [AnyView] {")
        let find = "case .visibility: FindVisibilityRow(current: data.details.findVisibility) { value, savedFor in store.confirmFindVisibility(value, viewer: savedFor) }"
        #expect(privacy.contains("ForEach(Array(settings.privacy.enumerated()), id: \\.offset)") && privacy.contains(find))
        #expect(me.components(separatedBy: "FindVisibilityRow(").count - 1 == 1 && !content.contains("FindVisibilityRow("), "one use, on the Privacy page (the unreachable general case no longer draws it)")
        #expect(!general.contains("startRow") && general.contains("settings.general.compactMap { item in") && general.contains("case .link(let entry): AnyView(SettingsLink(entry: entry))"))
        let row = Self.section(of: me, from: "private struct FindVisibilityRow: View {", to: "struct PhotoButton: View {")
        for token in ["Menu {", "ForEach(FindVisibility.allCases, id: \\.self)", "HubLabel(title: \"Who can find me\", symbol: \"eye\", neutralTitle: true)", ".accessibilityLabel(\"Who can find me\")", ".accessibilityValue(shown.label)",
                      ".accessibilityIdentifier(\"me.findVisibility\")", ".disabled(choice.isSaving)", "session.api.run(.accountPatch, AccountPatchInput(findVisibility: value))", "SaveEffects.maySend(startedFor: viewer, current: meScope(session))",
                      "SaveEffects.mayComplete(startedFor: viewer, current: current)", "confirmed(done, viewer)"] {
            #expect(row.contains(token), "\(token)")
        }
    }

    @Test(.enabled(if: SettingsPrivacyLayoutTests.appSources != nil)) func theLegacyStartCoachingStaysRemovedWhileTheTopFilterSignOutDeleteAndHelpSectionsAreUntouched() throws {
        let me = Self.source("MeScreen.swift")
        let content = Self.section(of: me, from: "private struct SettingsContent: View {", to: "struct PrivacyScreen: View {")
        for token in ["private var topRows: [MePage.Row] { settings.top.filter { $0.key != \"addChild\" && $0.key != \"start\" } }",
                      "SettingsNavRow(link: .help, title: \"Help & support\", symbol: HubSymbol.help, identifier: \"me.help\")",
                      "SettingsNavRow(link: .legal, title: \"Terms & privacy\", symbol: HubSymbol.legal, identifier: \"me.legal\")",
                      "if let signOut = settings.signOut { rows.append(AnyView(MeRow(row: signOut, iconed: true))) }", "if let delete = settings.delete { rows.append(AnyView(MeRow(row: delete, iconed: true))) }", ".refreshable { await reload() }"] {
            #expect(content.contains(token), "\(token)")
        }
        #expect(!content.contains("Toggle("), "the switch lives in its own row view, never inline in the list")
        #expect(!content.contains("startRow"), "the legacy Start coaching row stays removed from Settings")
    }

    @Test(.enabled(if: SettingsPrivacyLayoutTests.appSources != nil)) func theNewSwitchIsRenderedOnlyForAConfirmedValueDirectlyAfterTheFindRowInPrivacyAndNowhereElse() throws {
        let me = Self.source("MeScreen.swift")
        let content = Self.section(of: me, from: "private struct SettingsContent: View {", to: "struct PrivacyScreen: View {")
        let privacy = Self.section(of: me, from: "private struct PrivacyContent: View {", to: "private struct SettingsLink: View {")
        let guarded = "if let showName = data.details.showNameInNewGroups {\n                    ShowNameInNewGroupsRow(current: showName, store: store)\n                }"
        #expect(privacy.contains(guarded))
        let find = try #require(privacy.range(of: "FindVisibilityRow(current: data.details.findVisibility)"))
        let toggle = try #require(privacy.range(of: "ShowNameInNewGroupsRow(current: showName"))
        #expect(find.lowerBound < toggle.lowerBound)
        #expect(!content.contains("ShowNameInNewGroupsRow(") && me.components(separatedBy: "ShowNameInNewGroupsRow(").count - 1 == 1, "exactly one use, on the Privacy page")
        #expect(me.components(separatedBy: "private struct ShowNameInNewGroupsRow: View {").count - 1 == 1)
        for name in ["MeLook.swift", "SettingsScreens.swift", "InboxScreens.swift", "GroupDetailsScreen.swift", "MyPageScreen.swift"] {
            #expect(!Self.source(name).contains("showNameInNewGroups") && !Self.source(name).contains("ShowNameInNewGroups"), "\(name)")
        }
    }

    @Test(.enabled(if: SettingsPrivacyLayoutTests.appSources != nil)) func theSwitchRowCarriesTheFrozenLabelIdentifierPendingGuardAndSessionScopedSave() throws {
        let me = Self.source("MeScreen.swift")
        let row = Self.section(of: me, from: "private struct ShowNameInNewGroupsRow: View {", to: "struct PhotoButton: View {")
        #expect(!row.isEmpty)
        for token in ["Toggle(\"Show my name and photo in new groups\", isOn: Binding(get: { choice.shown }, set: { pick($0) }))", ".frame(minHeight: 44)", ".disabled(choice.isSaving)",
                      ".accessibilityIdentifier(\"me.showNameInNewGroups\")", ".onChange(of: current) { _, value in choice.sync(value) }",
                      "@State private var choice: OptimisticChoice<Bool>", "_choice = State(initialValue: OptimisticChoice(confirmed: current))",
                      "guard let token = choice.begin(value) else { return }", "SaveEffects.maySend(startedFor: viewer, current: meScope(session))",
                      "session.api.run(.accountPatch, AccountPatchInput(showNameInNewGroups: value))", "SaveEffects.mayComplete(startedFor: viewer, current: meScope(session))",
                      "SaveEffects.mayHandle(startedFor: viewer, current: now, visible: visible)", "SaveEffects.mayToast(startedFor: viewer, current: now, visible: visible) { toasts.error(failure) }"] {
            #expect(row.contains(token), "\(token)")
        }
        for token in ["Image(", "systemName", "Label(", "confirmationDialog", "Picker", "Menu", "footer", "Text(\"", "toasts.success", ".foregroundStyle(", "UserDefaults", "@AppStorage"] {
            #expect(!row.contains(token), "\(token)")
        }
        #expect(row.components(separatedBy: "accountPatch").count - 1 == 1)
    }

    @Test(.enabled(if: SettingsPrivacyLayoutTests.appSources != nil)) func theConfirmedValueComesOnlyFromTheAuthoritativeAccountReadAfterTheWriteAndNeverFromTheRequestedValue() throws {
        let me = Self.source("MeScreen.swift")
        let row = Self.section(of: me, from: "private struct ShowNameInNewGroupsRow: View {", to: "struct PhotoButton: View {")
        let write = try #require(row.range(of: "AccountPatchInput(showNameInNewGroups: value)"))
        let read = try #require(row.range(of: "confirmedValue = try await store.loadAuthoritative(session).details.showNameInNewGroups"))
        let settle = try #require(row.range(of: "choice.settle(token, with: confirmedValue)"))
        #expect(write.lowerBound < read.lowerBound && read.lowerBound < settle.lowerBound)
        #expect(!row.contains("choice.finish(") && !row.contains("settle(token, with: value)") && !row.contains("writeThrough") && !row.contains("replacing(showNameInNewGroups"))
        #expect(!row.contains("reload") && !row.contains("confirmed(done"), "no optimistic write-through and no unchecked reload")
        #expect(me.components(separatedBy: "choice.settle(").count - 1 == 1, "the only way the row adopts a value is the authoritative read")
        let afterRead = String(row[read.upperBound...])
        #expect(afterRead.contains("SaveEffects.mayComplete(startedFor: viewer, current: meScope(session))"), "the viewer guard still applies after the read")
        #expect(afterRead.contains("if let confirmedValue { choice.settle(token, with: confirmedValue) } else { choice.discard(token) }"))
        #expect(afterRead.contains("choice.discard(token)\n            if let latest = store.visible(for: viewer)?.details.showNameInNewGroups { choice.sync(latest) }"), "failure or a superseded read reverts and then adopts the latest authoritative snapshot")
        #expect(afterRead.contains("if let failure, !failure.isSuperseded {"), "a superseded read is not shown as an error")
        #expect(!me.contains("confirmShowNameInNewGroups"))
        #expect(!row.contains("store.load("), "the row never settles from the shared warm load")
    }

    @Test(.enabled(if: SettingsPrivacyLayoutTests.appSources != nil)) func theAuthoritativeLoadSettlesOnlyAFreshReadThatOwnsItsTicketWhileTheWarmLoadKeepsItsExistingBehaviour() throws {
        let me = Self.source("MeScreen.swift")
        let store = Self.section(of: me, from: "final class MeSnapshotStore {", to: "private struct MeContent: View {")
        let warm = Self.section(of: store, from: "    func load(_ session: SessionStore)", to: "    func loadAuthoritative(")
        let strict = Self.section(of: store, from: "    func loadAuthoritative(", to: "    func refresh(")
        #expect(!warm.isEmpty && !strict.isEmpty)
        #expect(warm.contains("guard let shown = held.complete(ticket, with: fresh, startedFor: viewer, current: meScope(session), alive: !Task.isCancelled) else { throw .superseded }") && warm.contains("return shown"), "the warm load is unchanged")
        #expect(store.contains("_ = try? await load(session)"), "refresh still uses the warm load")
        for token in ["let viewer = meScope(session)", "let ticket = held.begin(for: viewer)", "do throws(APIError) { fresh = try await MeScreen.load(session) } catch {",
                      "guard !Task.isCancelled, held.owns(ticket, startedFor: viewer, current: meScope(session)) else { throw .superseded }",
                      "guard let owned = held.completeAuthoritative(ticket, with: fresh, startedFor: viewer, current: meScope(session), alive: !Task.isCancelled) else { throw .superseded }",
                      "return owned"] {
            #expect(strict.contains(token), "\(token)")
        }
        #expect(!strict.contains("held.complete(") && !strict.contains("visible(for"), "no fallback to the cached snapshot")
        #expect(me.components(separatedBy: "loadAuthoritative(").count - 1 == 2, "one declaration and the Privacy row as the only caller")
    }

    @Test(.enabled(if: SettingsPrivacyLayoutTests.appSources != nil)) func theFindRowDoesNotReadOrWriteTheNewFieldAndTheNewRowDoesNotReadOrWriteTheFindField() throws {
        let me = Self.source("MeScreen.swift")
        let find = Self.section(of: me, from: "private struct FindVisibilityRow: View {", to: "private struct ShowNameInNewGroupsRow: View {")
        let row = Self.section(of: me, from: "private struct ShowNameInNewGroupsRow: View {", to: "struct PhotoButton: View {")
        #expect(!find.isEmpty && !row.isEmpty)
        #expect(!find.contains("showNameInNewGroups") && !find.contains("ShowNameInNewGroups"))
        #expect(!row.contains("findVisibility") && !row.contains("FindVisibility"))
        #expect(find.contains("AccountPatchInput(findVisibility: value)") && !find.contains("AccountPatchInput(showNameInNewGroups"))
    }
}
