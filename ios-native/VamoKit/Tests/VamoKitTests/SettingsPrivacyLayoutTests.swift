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

    @Test(.enabled(if: SettingsPrivacyLayoutTests.appSources != nil)) func theSettingsListOrdersTopAccountCoachingGeneralHelpSignOutDelete() throws {
        let me = Self.source("MeScreen.swift")
        let content = Self.section(of: me, from: "private struct SettingsContent: View {", to: "struct PrivacyScreen: View {")
        #expect(!content.isEmpty)
        let marks = ["WhiteCard(rows: topRows.map", "WhiteCard(rows: accountRows)", "WhiteCard(rows: coachingRows)", "WhiteCard(rows: generalRows)", "WhiteCard(rows: helpRows)", "WhiteCard(rows: actionRows"]
        var positions: [String.Index] = []
        for mark in marks { positions.append(try #require(content.range(of: mark), "\(mark)").lowerBound) }
        #expect(positions == positions.sorted())
        #expect(try #require(content.range(of: "SvgSettingsRow(link: .accountSecurity")).lowerBound < (try #require(content.range(of: "SvgSettingsRow(link: .accountPrivacy")).lowerBound), "Password opens before Privacy")
        #expect(!content.contains("EPCardHeading"), "the settings cards carry no headings")
        #expect(!content.contains("Section(\"Privacy\")"), "Privacy is a link to its own page now")
        #expect(content.contains("if !topRows.isEmpty {"))
    }

    @Test(.enabled(if: SettingsPrivacyLayoutTests.appSources != nil)) func theFindRowIsRenderedOnlyOnThePrivacyPageWithTheSameConstructionAndGeneralKeepsItsOtherContents() throws {
        let me = Self.source("MeScreen.swift")
        let content = Self.section(of: me, from: "private struct SettingsContent: View {", to: "struct PrivacyScreen: View {")
        let privacy = Self.section(of: me, from: "private struct PrivacyContent: View {", to: "struct LegalScreen: View {")
        let general = Self.section(of: content, from: "private var generalRows: [AnyView] {", to: "private var helpRows: [AnyView] {")
        let find = "FindVisibilityRow(current: data.details.findVisibility) { choosingVisibility = true }"
        #expect(privacy.contains("WhiteCard(rows: privacyRows, dividerLeading: 16)") && privacy.contains("settings.privacy.map") && privacy.contains(find))
        #expect(me.components(separatedBy: "FindVisibilityRow(").count - 1 == 1 && !content.contains("FindVisibilityRow("), "one use, on the Privacy page (the unreachable general case no longer draws it)")
        #expect(!general.contains("startRow") && general.contains("settings.general.compactMap { item in") && general.contains("case .link(let entry): AnyView(SvgSettingsRow(link: AppLink.parse(entry.path), title: entry.title, strokes: serverRowArt(for: entry.id), identifier: entry.id, value: entry.detail))"))
        let row = Self.section(of: me, from: "private struct FindVisibilityRow: View {", to: "struct FindVisibilityScreen: View {")
        for token in ["EPRowLabel(title: \"Who can find you\", subtitle: current.label, minHeight: 56) { SvgChevron() }", ".accessibilityLabel(\"Who can find you\"", ".accessibilityValue(current.label)",
                      ".accessibilityIdentifier(\"me.findVisibility\")"] {
            #expect(row.contains(token), "\(token)")
        }
    }

    @Test(.enabled(if: SettingsPrivacyLayoutTests.appSources != nil)) func theLegacyStartCoachingStaysRemovedWhileTopHelpLegalActionsFollowTheTour() throws {
        let me = Self.source("MeScreen.swift")
        let content = Self.section(of: me, from: "private struct SettingsContent: View {", to: "struct PrivacyScreen: View {")
        for token in ["private var topRows: [MePage.Row] { settings.top.filter { ![\"addChild\", \"parentalControls\", \"start\", \"password\", \"privacy\", \"terms\", \"privacyPolicy\"].contains($0.key) } }",
                      "SvgSettingsRow(link: .help, title: \"Help & support\", strokes: SettingsIconArt.headset, identifier: \"me.help\")",
                      "svgLegalRow(title: \"Terms of Service\", strokes: SettingsIconArt.scrollText, identifier: \"me.terms\", document: terms)",
                      "svgLegalRow(title: \"Privacy Policy\", strokes: SettingsIconArt.fileText, identifier: \"me.privacyPolicy\", document: privacy)",
                      "if let signOut = settings.signOut { rows.append(AnyView(SvgSignOutRow(row: signOut))) }", "if let delete = settings.delete { rows.append(AnyView(MeRow(row: delete))) }", ".refreshable { await reload() }"] {
            #expect(content.contains(token), "\(token)")
        }
        #expect(!content.contains("Toggle("), "the switch lives in its own row view, never inline in the list")
        #expect(!content.contains("startRow"), "the legacy Start coaching row stays removed from Settings")
    }

    @Test(.enabled(if: SettingsPrivacyLayoutTests.appSources != nil)) func theNewSwitchIsRenderedOnlyForAConfirmedValueDirectlyAfterTheFindRowInPrivacyAndNowhereElse() throws {
        let me = Self.source("MeScreen.swift")
        let content = Self.section(of: me, from: "private struct SettingsContent: View {", to: "struct PrivacyScreen: View {")
        let privacy = Self.section(of: me, from: "private struct PrivacyContent: View {", to: "struct LegalScreen: View {")
        let guarded = "if let showName = data.details.showNameInNewGroups {\n            rows.append(AnyView(ShowNameInNewGroupsRow(current: showName, store: store)))\n        }"
        #expect(privacy.contains(guarded))
        let find = try #require(privacy.range(of: "FindVisibilityRow(current: data.details.findVisibility)"))
        let toggle = try #require(privacy.range(of: "ShowNameInNewGroupsRow(current: showName"))
        #expect(find.lowerBound < toggle.lowerBound)
        #expect(!content.contains("ShowNameInNewGroupsRow(") && me.components(separatedBy: "ShowNameInNewGroupsRow(").count - 1 == 1, "exactly one use, on the Privacy page")
        #expect(me.components(separatedBy: "private struct ShowNameInNewGroupsRow: View {").count - 1 == 1)
        for name in ["MeLook.swift", "SettingsScreens.swift", "InboxScreens.swift", "GroupDetailsScreen.swift", "MeProfile.swift", "EditProfileScreen.swift", "ShareProfileScreen.swift", "CoachProfileEdit.swift"] {
            #expect(!Self.source(name).contains("showNameInNewGroups") && !Self.source(name).contains("ShowNameInNewGroups"), "\(name)")
        }
    }

    @Test(.enabled(if: SettingsPrivacyLayoutTests.appSources != nil)) func theSwitchRowCarriesTheFrozenLabelIdentifierPendingGuardAndSessionScopedSave() throws {
        let me = Self.source("MeScreen.swift")
        let row = Self.section(of: me, from: "private struct ShowNameInNewGroupsRow: View {", to: "struct PhotoButton: View {")
        #expect(!row.isEmpty)
        for token in ["EPRowLabel(title: \"Show your name and photo in new groups\", minHeight: 56)", "SwitchButton(on: choice.shown, action: { pick(!choice.shown) }, label: \"Show your name and photo in new groups\")", ".disabled(choice.isSaving)",
                      ".accessibilityIdentifier(\"me.showNameInNewGroups\")", ".onChange(of: current) { _, value in choice.sync(value) }",
                      "@State private var choice: OptimisticChoice<Bool>", "_choice = State(initialValue: OptimisticChoice(confirmed: current))",
                      "guard let token = choice.begin(value) else {", "SaveEffects.maySend(startedFor: viewer, current: nowScope)",
                      "session.api.run(.updateAccount, AccountPatchInput(showNameInNewGroups: value))", "SaveEffects.mayComplete(startedFor: viewer, current: meScope(session))",
                      "SaveEffects.mayHandle(startedFor: viewer, current: now, visible: visible)", "SaveEffects.mayToast(startedFor: viewer, current: now, visible: visible) { toasts.error(failure) }"] {
            #expect(row.contains(token), "\(token)")
        }
        for token in ["Image(", "systemName", " Label(", "confirmationDialog", "Picker", "Menu", "footer", "toasts.success", "UserDefaults", "@AppStorage"] {
            #expect(!row.contains(token), "\(token)")
        }
        #expect(row.contains("When off, other members see a random nickname"), "the explainer names the nickname")
        #expect(row.components(separatedBy: ".updateAccount").count - 1 == 1)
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

    @Test(.enabled(if: SettingsPrivacyLayoutTests.appSources != nil)) func theVisibilityPageShowsThePickedLineAndConfirmsWithUpdated() throws {
        let me = Self.source("MeScreen.swift")
        let screen = Self.section(of: me, from: "struct FindVisibilityScreen: View {", to: "private struct ShowNameInNewGroupsRow: View {")
        #expect(screen.contains("shown.savedText") && screen.contains("Lessons and classes you offer stay in Find.") && screen.contains(".accessibilityIdentifier(\"me.findVisibility.line\")"))
        #expect(screen.contains("toasts.success(\"Updated.\")"))
        #expect(me.contains("Groups you already joined stay as they are."))
    }

    @Test(.enabled(if: SettingsPrivacyLayoutTests.appSources != nil)) func theFindBySwitchesShowALoaderUntilTheFirstReadSettles() {
        let section = Self.source("PrivacyFindBySection.swift")
        #expect(section.contains("} else if !attempted {") && section.contains(".accessibilityIdentifier(\"me.privacy.loading\")"), "a loader keeps the section non-empty so .task fires")
        #expect(section.contains("defer { attempted = true }"), "one settled read hides the loader for good")
    }
}
