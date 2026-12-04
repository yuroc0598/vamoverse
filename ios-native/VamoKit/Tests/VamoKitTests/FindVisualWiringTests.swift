import Foundation
import Testing
@testable import VamoKit

struct FindVisualWiringTests {
    private typealias S = CalendarPaletteSpec

    private static let appSources: URL? = {
        var directory = URL(fileURLWithPath: #filePath)
        for _ in 0..<4 { directory.deleteLastPathComponent() }
        let candidate = directory.appendingPathComponent("Vamoverse", isDirectory: true)
        return FileManager.default.fileExists(atPath: candidate.appendingPathComponent("FindLook.swift").path) ? candidate : nil
    }()

    private static func source(_ name: String) -> String {
        guard let root = appSources else { return "" }
        return (try? String(contentsOf: root.appendingPathComponent(name), encoding: .utf8)) ?? ""
    }

    private static func allSources() -> [(name: String, text: String)] {
        guard let root = appSources, let names = try? FileManager.default.contentsOfDirectory(atPath: root.path) else { return [] }
        return names.filter { $0.hasSuffix(".swift") }.sorted().map { ($0, source($0)) }
    }

    @Test func theFrozenFindBorderIsUnchangedAndTheFindFieldExceptionIsASeparateTokenMeetingTheBoundaryContrast() {
        #expect(S.findFieldBorder == 0xD5D5D9 && S.findIdleBorder == 0x8F8F96 && S.findIdleBorder != S.findFieldBorder)
        #expect(S.contrast(S.findFieldBorder, S.paper) < 3.0 && S.contrast(S.findFieldBorder, S.surface) < 3.0)
        #expect(S.contrast(S.findIdleBorder, S.paper) >= 3.0 && S.contrast(S.findIdleBorder, S.surface) >= 3.0)
        #expect(S.contrast(S.accent, S.paper) >= 7 && S.contrast(S.accent, S.surface) >= 7)
        #expect(S.contrast(S.ink, S.paper) >= 4.5 && S.contrast(S.muted, S.paper) >= 4.5)
        #expect(S.luminance(S.paper) > S.luminance(S.findIdleBorder))
    }

    @Test func theAppSourceAnchorIsPresentWhenTheVerificationRunRequiresIt() {
        let required = ProcessInfo.processInfo.environment["VAMO_REQUIRE_APP_SOURCES"] == "1"
        let present = Self.appSources != nil
        print("FIND VISUAL gate: required=\(required) appSourcesPresent=\(present)")
        #expect(present || !required)
    }

    @Test(.enabled(if: FindVisualWiringTests.appSources != nil)) func everyFindStyleAppliesInLightOnlyAndEachDarkBranchIsTheOriginalValue() {
        let look = Self.source("FindLook.swift")
        for token in ["static let rowMinHeight: CGFloat = 62", "static let rowExtraPadding: CGFloat = 6", "static let fieldRadius: CGFloat = 8", "static let fieldHeight: CGFloat = 44", "static let fieldInset: CGFloat = 10", "Color(hex: CalendarPaletteSpec.findIdleBorder)"] {
            #expect(look.contains(token), "\(token)")
        }
        #expect(look.contains(".listRowSeparatorTint(scheme == .light ? CalendarPalette.line : nil)") && look.contains(".tint(scheme == .light ? CalendarPalette.accent : nil)"))
        #expect(look.contains(".frame(minHeight: light ? FindLook.fieldHeight : nil)") && look.contains(".padding(.horizontal, light ? FindLook.fieldInset : 0)"))
        #expect(look.contains(".background(light ? Color(hex: CalendarPaletteSpec.paper) : Color.clear, in: RoundedRectangle(cornerRadius: FindLook.fieldRadius))"))
        #expect(look.contains(".strokeBorder(light ? (focused ? CalendarPalette.accent : FindLook.idleBorder) : Color.clear, lineWidth: light && focused ? 2 : 1)"))
        #expect(look.contains("struct FindFieldLook: ViewModifier {\n    let focused: Bool") && look.contains("func findFieldLook(focused: Bool) -> some View { modifier(FindFieldLook(focused: focused)) }"))
        #expect(!look.contains("findFieldBorder") && !look.contains("FindLook.fieldBorder") && !look.contains("text.isEmpty") && !look.contains("query") && !look.contains("area"))
        #expect(look.contains(".padding(.vertical, scheme == .light ? FindLook.rowExtraPadding : 0)") && look.contains(".frame(minHeight: scheme == .light ? FindLook.rowMinHeight : nil)"))
        #expect(!look.contains("photoUrl") && !look.contains("Avatar") && !look.contains("URL(") && !look.contains("session.") && !look.contains("AsyncImage"))
        for (name, text) in Self.allSources() {
            #expect(!text.contains("preferredColorScheme") && !text.contains("overrideUserInterfaceStyle") && !text.contains("UIUserInterfaceStyle"), "\(name)")
        }
    }

    @Test(.enabled(if: FindVisualWiringTests.appSources != nil)) func theStyleTouchesOnlyTheFindScreenAndSharedRowsKeepTheirOwnSources() {
        for (name, text) in Self.allSources() where !["FindLook.swift", "FindScreen.swift"].contains(name) {
            for token in ["findListStyle", "findFieldLook", "findRowLook", "FindLook"] { #expect(!text.contains(token), "\(name) \(token)") }
        }
        let find = Self.source("FindScreen.swift")
        #expect(find.components(separatedBy: ".findFieldLook(focused:").count - 1 == 2)
        #expect(find.components(separatedBy: "@FocusState").count - 1 == 1 && find.contains("private enum FindField { case area, query }"))
        #expect(find.components(separatedBy: ".findRowLook()").count - 1 == 3)
        #expect(find.components(separatedBy: ".findListStyle()").count - 1 == 1)
        #expect(!Self.source("Components.swift").contains("findRowLook") && !Self.source("EventScreens.swift").contains("findRowLook"))
    }

    @Test(.enabled(if: FindVisualWiringTests.appSources != nil)) func dataFiltersRoutesBadgesStringsAndIdentifiersAreUntouchedAndNoPhotoIsProjected() {
        let find = Self.source("FindScreen.swift")
        for token in ["TextField(\"City or courts (e.g. Fremont)\", text: $area).textContentType(.addressCity).submitLabel(.search).onSubmit(search).focused($focusedField, equals: .area).findFieldLook(focused: focusedField == .area)", "TextField(\"Name or keyword\", text: $query).submitLabel(.search).onSubmit(search).focused($focusedField, equals: .query).findFieldLook(focused: focusedField == .query)", "Button(\"Search\", action: search)", "Picker(\"Type\", selection: $type) { ForEach(Self.types, id: \\.0) { Text($0.1).tag($0.0) } }", ".pickerStyle(.segmented)", ".listRowBackground(Color.clear)", ".listRowInsets(EdgeInsets())", "NavigationLink(value: AppLink.provider(slug: provider.slug)) { ProviderCardRow(provider: provider, type: type).findRowLook() }", "NavigationLink(value: AppLink.event(id: event.id))", "NavigationLink(value: AppLink.session(id: s.id))", "FindTypeLine.session(kind: s.kind, capacity: s.capacity)", "FindTypeLine.event(kind: event.kind, dayCount: event.dayCount)", "Image(systemName: \"checkmark.shield.fill\").foregroundStyle(.green).accessibilityLabel(\"Safety check completed\")", "session.api.run(.findProviders, input)", "session.api.run(.findSessions, input)", "session.api.run(.findEvents, FindEventsInput(area: input.area, query: input.query))", "let sessions = type == \"hitting\" ? [] : try await session.api.run(.findSessions, input)", ".listStyle(.plain)", ".navigationTitle(Labels.shared.find(\"title\"))", ".navigationBarTitleDisplayMode(.inline)", ".task(id: type) { await load() }", ".refreshable { await load() }", "Section(Labels.shared.find(\"events\"))", "Section(\"Open group lessons this week and next\")", "ContentUnavailableView(\"No one matches yet\"", "\"session.row."] {
            #expect(find.contains(token), "\(token)")
        }
        #expect(find.contains("Text(roles).font(.subheadline).foregroundStyle(CalendarMutedStyle())") && find.contains(".font(.caption).foregroundStyle(CalendarMutedStyle()).multilineTextAlignment(.trailing)"))
        #expect(!find.contains("Avatar(") && !find.contains("AsyncImage") && !find.contains("photoUrl") && !find.contains("avatarUrl"))
        #expect(find.contains("Text(\"\\(VamoFormat.money(rate))/hr\").font(.subheadline.weight(.medium))") && find.contains("\"Next opening \\(VamoFormat.dateTime($0, timeZone: defaultTimeZone))\"") && find.contains("\"No openings soon\""))
    }
}
