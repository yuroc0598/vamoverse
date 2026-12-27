import Foundation
import Testing
@testable import VamoKit

struct SettingsRegroupWiringTests {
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

    @Test(.enabled(if: SettingsRegroupWiringTests.appSources != nil)) func theSettingsIndexIsAccountCoachingGeneralHelpThenOneSeparateSignOutAndDeleteGroup() throws {
        let me = Self.source("MeScreen.swift")
        let content = Self.section(of: me, from: "private struct SettingsContent: View {", to: "struct PrivacyScreen: View {")
        let marks = ["private var accountRows: [AnyView] {", "SvgSettingsRow(link: .accountSecurity, title: \"Password\", strokes: SettingsIconArt.keyRound, fills: SettingsIconArt.keyRoundFill, identifier: \"me.password\")",
                     "SvgSettingsRow(link: .accountPrivacy, title: \"Privacy\", strokes: SettingsIconArt.shield, identifier: \"me.privacy\")", "rows.append(AnyView(SvgSettingsRow(link: AppLink.parse(parentalControls.path), title: parentalControls.title, strokes: SettingsIconArt.userRoundCog, identifier: parentalControls.id, value: parentalControls.detail)))",
                     "private var generalRows: [AnyView] {", "SvgSettingsRow(link: .aiConnect, title: ConnectorCopy.settingsRow, strokes: SettingsIconArt.sparkles, identifier: \"settings.connectAgents\")",
                     "private var coachingRows: [AnyView] {", "SvgSettingsRow(link: AppLink.parse(entry.path), title: coachTitle(for: entry) ?? entry.title, strokes: serverRowArt(for: entry.id), identifier: entry.id, value: coachValue(for: entry))",
                     "private var helpRows: [AnyView] {", "SvgSettingsRow(link: .help, title: \"Help & support\", strokes: SettingsIconArt.headset, identifier: \"me.help\")",
                     "svgLegalRow(title: \"Terms of Service\", strokes: SettingsIconArt.scrollText, identifier: \"me.terms\", document: terms)", "svgLegalRow(title: \"Privacy Policy\", strokes: SettingsIconArt.fileText, identifier: \"me.privacyPolicy\", document: privacy)",
                     "private var actionRows: [AnyView] {", "SvgSignOutRow(row: signOut)", "MeRow(row: delete)",
                     "WhiteCard(rows: topRows.map { AnyView(MeRow(row: $0)) })", "WhiteCard(rows: accountRows)", "WhiteCard(rows: coachingRows)", "WhiteCard(rows: generalRows)", "WhiteCard(rows: helpRows)", "if !actionRows.isEmpty {", "WhiteCard(rows: actionRows"]
        var positions: [String.Index] = []
        for mark in marks { positions.append(try #require(content.range(of: mark), "\(mark)").lowerBound) }
        #expect(positions == positions.sorted())
        #expect(!content.contains("EPCardHeading"), "the settings cards carry no headings")
        #expect(Self.section(of: content, from: "if !actionRows.isEmpty {", to: "            }\n            .padding(.bottom, 24)").components(separatedBy: "WhiteCard(").count - 1 == 1, "Sign out and Delete account share exactly one separate card")
        #expect(content.contains("WhiteCard(rows: actionRows, dividerLeading: 0).padding(.top, 20)") && content.contains("ScrollView {") && !content.contains("List {"), "the Settings index is boxed cards with a gap before the account actions")
        #expect(me.contains("static let credit = \"Lucide icons, ISC License, Lucide contributors. Arcs pre-converted to cubics.\""), "the icon art carries its Lucide credit")
    }

    @Test(.enabled(if: SettingsRegroupWiringTests.appSources != nil)) func everyDestinationHasItsOwnGlyphAndSignOutAndDeleteCarryTheirIconsAndAlerts() {
        let look = Self.source("MeLook.swift")
        let symbols = Self.section(of: look, from: "enum HubSymbol {", to: "\n}\n")
        for token in ["case \"settings.profile\": \"person\"", "case \"me.parentalControls\": \"figure.and.child.holdinghands\"", "case \"me.notifications\": \"bell\"", "case \"me.calendarSync\": \"calendar\"",
                      "static let password = \"key\"", "static let privacy = \"eye\"", "static let help = \"questionmark.circle\"", "static let legal = \"doc.text\"",
                      "static let signOut = \"rectangle.portrait.and.arrow.right\"", "static let delete = \"trash\"", "static let settings = \"gearshape\"", "case \"lessons\": \"tennis.racket\"", "case \"hitting\": \"figure.tennis\"", "static let lessons = \"tennis.racket\""] {
            #expect(symbols.contains(token), "\(token)")
        }
        #expect(!symbols.contains("\"gearshape\"\n") || symbols.contains("static let settings = \"gearshape\""), "Notifications no longer shares the Settings glyph")
        let me = Self.source("MeScreen.swift")
        let row = Self.section(of: me, from: "private struct MeRow: View {", to: "extension FindVisibility")
        #expect(row.contains("EPRowLabel(title: row.title, symbol: HubSymbol.signOut, iconStyle: .plain, leadingColumn: EmeraldPearl.Geometry.cardIconColumn, emphasis: true, minHeight: EmeraldPearl.Geometry.cardRowHeight, iconGlyph: EmeraldPearl.Geometry.cardGlyphSize, iconAlignment: .leading) { EPChevron() }") && row.contains("EPRowLabel(title: row.title, symbol: HubSymbol.delete, iconStyle: .plain, leadingColumn: EmeraldPearl.Geometry.cardIconColumn, role: .destructive, emphasis: true, minHeight: EmeraldPearl.Geometry.cardRowHeight, iconGlyph: EmeraldPearl.Geometry.cardGlyphSize, iconAlignment: .leading) { EPChevron() }"))
        #expect(row.contains(".alert(\"Sign out?\", isPresented: $confirmingSignOut) {") && row.contains("Text(\"End this session on this device.\")") && row.contains("Button(\"Sign out\", role: .destructive) { session.signOut() }"))
    }

    @Test(.enabled(if: SettingsRegroupWiringTests.appSources != nil)) func theSettingsRowsDrawTwelveLucideIconsWithCreditAndOneArtPerServerRow() {
        let me = Self.source("MeScreen.swift")
        let art = Self.section(of: me, from: "private enum SettingsIconArt {", to: "struct LegalScreen: View {")
        #expect(art.contains("static let credit = \"Lucide icons, ISC License, Lucide contributors. Arcs pre-converted to cubics.\""))
        for name in ["keyRound", "keyRoundFill", "shield", "userRoundCog", "mapPin", "timer", "calendarX", "bell", "calendarCheck", "sparkles", "headset", "scrollText", "fileText"] {
            #expect(art.contains("static let " + name + " = [\"M"), "\(name)")
        }
        #expect(art.contains("static let timer = [\"M10 2L14 2\", \"M12 14L15 11\""), "the timer keeps its button and hands")
        let mapping = Self.section(of: me, from: "private func serverRowArt(for id: String) -> [String]? {", to: "private var hitterOnly: Bool {")
        for (id, icon) in [("settings.homeCourts", "mapPin"), ("settings.coachGap", "timer"), ("settings.cancelRules", "calendarX"), ("me.notifications", "bell"), ("me.calendarSync", "calendarCheck")] {
            #expect(mapping.contains("case \"" + id + "\": return SettingsIconArt." + icon), "\(id)")
        }
        #expect(mapping.contains("default: return nil"), "unknown server rows render without an icon")
    }

    @Test(.enabled(if: SettingsRegroupWiringTests.appSources != nil)) func theDeleteAccountBoxNeedsTheTypedWordAndKeepsTheExistingDeleteCall() {
        let settings = Self.source("SettingsScreens.swift")
        let screen = Self.section(of: settings, from: "struct DeleteAccountScreen: View {", to: "private struct DeleteAccountSection: View {")
        let section = Self.section(of: settings, from: "private struct DeleteAccountSection: View {", to: "struct PublicPageEditScreen: View {")
        #expect(screen.contains("EPConfirmCard(") && screen.contains("title: \"Delete your account?\"") && screen.contains("field: AnyView(deleteField)") && screen.contains("actionEnabled: typed == \"DELETE\"") && !screen.contains(".alert("), "the last question is the shared card with a field, over the whole screen")
        #expect(screen.contains("cardId: \"account.delete.confirm\"") && screen.contains("goId: \"account.delete.confirmGo\"") && screen.contains("backId: \"account.delete.confirmBack\""))
        #expect(screen.contains("your children’s data. It can’t be undone.") && screen.contains("Text(\"Type DELETE to continue\")") && screen.contains("Text(\"Type DELETE exactly to continue.\")") && screen.contains(".accessibilityIdentifier(\"account.delete.confirmField\")"))
        #expect(screen.contains("guard typed == \"DELETE\" else { return }") && screen.contains("session.api.run(.deleteAccount, DeleteAccountInput(confirm: typed, proof: proof))") && screen.contains("session.signOut()"))
        #expect(screen.contains("toasts.warn(deleteStaleSentence(cancel: fresh.toCancel.count, settle: fresh.toSettle.count))"), "a 409 recounts the fresh blockers")
        #expect(screen.contains(".listDeleteBlockers") && screen.contains("DeleteAccountSection(blockers: data)") && screen.contains("DeleteVerifyPage(maskedPhone:"))
        #expect(section.contains("Text(!blockers.children.isEmpty ?") && section.contains("your children’s data.") && section.contains("DeleteBlockersSections(blockers: blockers) { onVerify() }") && !section.contains("session.api.run("), "the section only renders what the screen loaded")
        #expect(!section.contains("ReasonSheet"))
    }

    @Test(.enabled(if: SettingsRegroupWiringTests.appSources != nil)) func theMeRootAlignsEveryLabelToTheProfileNameThroughOneAvatarWidthColumn() {
        #expect(Self.source("MeLook.swift").contains("EPRowLabel(title: title, symbol: symbol, iconStyle: .plain, leadingColumn: EmeraldPearl.Geometry.avatarColumn, emphasis: true, minHeight: EmeraldPearl.Geometry.rowHeight - EmeraldPearl.Geometry.hairline)"))
        #expect(Self.source("EPControls.swift").contains(".frame(minHeight: minHeight, alignment: .leading)") && Self.source("EPControls.swift").contains("var minHeight = EmeraldPearl.Geometry.rowHeight"))
    }

    @Test(.enabled(if: SettingsRegroupWiringTests.appSources != nil)) func theDeleteAccountPageActionIsAFullWidthOutlinedRedButtonBelowTheDescription() {
        let settings = Self.source("SettingsScreens.swift")
        let section = Self.section(of: settings, from: "private struct DeleteAccountSection: View {", to: "struct PublicPageEditScreen: View {")
        let card = Self.section(of: Self.source("InboxScreens.swift"), from: "struct EPConfirmCard: View {", to: "private struct DirectSettingsScreen: View {")
        #expect(card.contains("actionButton(title: actionLabel, tone: actionTone, id: goId, run: onAction)"))
        #expect(card.contains(".frame(maxWidth: .infinity, minHeight: 48)") && card.contains(".foregroundStyle(tone == .confirm ? EP.white : EP.red)") && card.contains(".strokeBorder(tone == .confirm ? EP.green : EP.red, lineWidth: 1)") && card.contains("var actionTone: EPConfirmTone = .destructive"))
        #expect(section.contains("DeleteBlockersSections(blockers: blockers) { onVerify() }"))
        let screen = Self.section(of: settings, from: "struct DeleteAccountScreen: View {", to: "private struct DeleteAccountSection: View {")
        #expect(screen.contains("actionLabel: \"Delete account\"") && screen.contains("goId: \"account.delete.confirmGo\""))
        let privacy = LegalText.normalized(LegalText.privacy)
        #expect(privacy.contains("we delete your profile, photos, children, phone, email, calendar links and connected assistants") && privacy.contains("Records of payments are kept for 7 years"))
        #expect(section.contains("Deleting your account permanently removes your profile and your children’s data.") && section.contains("Deleting your account permanently removes your profile."))
        #expect(screen.contains("DeleteVerifyPage(maskedPhone:") && screen.contains("actionEnabled: typed == \"DELETE\"") && screen.contains("guard typed == \"DELETE\" else { return }"))
        let gate = Self.section(of: Self.source("DeleteAccountFlow.swift"), from: "struct DeleteBlockersSections: View {", to: "struct DeleteVerifyPage: View {")
        #expect(gate.contains("Button(\"Continue to verification\") { onContinue() }") && gate.contains(".disabled(!blockers.canDelete)") && gate.contains("Upcoming bookings to cancel first") && gate.contains("Payments to settle first"))
    }

    @Test(.enabled(if: SettingsRegroupWiringTests.appSources != nil)) func theMeSheetIsOneHairlineSeparatedCardOfPlainIconRowsAndTheSettingsIndexIsBoxedCards() {
        let profile = Self.source("MeProfile.swift")
        let sheet = Self.section(of: profile, from: "private var sheet: some View {", to: "private var moneyLink: AppLink {")
        #expect(!sheet.isEmpty && sheet.contains("MeProfileCardRow(icon: \"clock\", title: \"Past Sessions\", value: nil)") && sheet.contains("EPCardDivider().padding(.horizontal, 16)") && sheet.contains("ScrollView") == false)
        #expect(sheet.contains(".accessibilityIdentifier(\"me.settings\")"))
        let me = Self.source("MeScreen.swift")
        let control = Self.source("EPControls.swift")
        let cards = Self.section(of: control, from: "struct EPCardRows: View {", to: "struct EPCardDivider: View {")
        #expect(cards.contains("row.padding(.horizontal, EmeraldPearl.Geometry.sheetPadding)") && cards.contains("if index > 0 { EPCardDivider() }") && cards.contains("EPSectionHeading(title, tracking: EmeraldPearl.Geometry.headingTracking)") && cards.contains(".padding(.leading, EmeraldPearl.Geometry.cardHeadingInset)") && cards.contains("strokeBorder(EP.hairline"), "the card rows are padded but the hairlines run to the card edges")
        let label = Self.section(of: me, from: "private struct SvgRowLabel: View {", to: "private struct SvgSettingsRow: View {")
        #expect(label.contains("SvgPathShape(data: strokes)") && label.contains(".stroke(EP.iconPlain, style: StrokeStyle(lineWidth: 2, lineCap: .round, lineJoin: .round))") && label.contains(".frame(width: 24, height: 24)") && label.contains("SvgPathShape(data: fills)") && label.contains(".fill(EP.iconPlain)") && label.contains(".frame(minHeight: 56, alignment: .leading)"))
        let row = Self.section(of: me, from: "private struct SvgSettingsRow: View {", to: "private enum SettingsIconArt {")
        #expect(row.contains("NavigationLink(value: link) {") && row.contains("SvgRowLabel(title: title, strokes: strokes, fills: fills, value: value)") && row.contains(".buttonStyle(.plain)"))
    }

    @Test(.enabled(if: SettingsRegroupWiringTests.appSources != nil)) func theSettingsCardsAreBorderless16WithWordInsetDividersAndALightChevron() {
        let me = Self.source("MeScreen.swift")
        let card = Self.section(of: me, from: "struct WhiteCard: View {", to: "private struct SvgSignOutRow: View {")
        #expect(card.contains("RoundedRectangle(cornerRadius: 16, style: .continuous)") && !card.contains("strokeBorder") && card.contains("var dividerLeading: CGFloat = 52"))
        #expect(card.contains("Rectangle().fill(EP.hairline).frame(height: EmeraldPearl.Geometry.hairline).padding(.leading, dividerLeading)"))
        #expect(card.contains("row.padding(.horizontal, EmeraldPearl.Geometry.sheetPadding)") && card.contains(".background(shape.fill(EP.white))"))
        let chevron = Self.section(of: me, from: "struct SvgChevron: View {", to: "struct WhiteCard: View {")
        #expect(chevron.contains("Image(systemName: \"chevron.right\")") && chevron.contains(".font(.system(size: 13, weight: .light))"))
        let signOut = Self.section(of: me, from: "private struct SvgSignOutRow: View {", to: "private enum SettingsIconArt {")
        #expect(signOut.contains("Text(row.title).foregroundStyle(Color.primary).frame(maxWidth: .infinity, minHeight: 44, alignment: .center)"))
        #expect(signOut.contains(".accessibilityIdentifier(\"settings.signOut\")") && signOut.contains(".alert(\"Sign out?\", isPresented: $askingSignOut) {"))
        #expect(signOut.contains("Button(\"Sign out\", role: .destructive) { session.signOut() }") && signOut.contains("Text(\"End this session on this device.\")"))
    }

    @Test(.enabled(if: SettingsRegroupWiringTests.appSources != nil)) func theAddAChildFormIsOneCardWithNameYearListConsentAndAlwaysActiveContinue() {
        let family = Self.source("FamilyScreen.swift")
        let section = Self.section(of: family, from: "private struct AddJuniorSection: View {", to: "struct PlayerProfileForm: View {")
        #expect(section.contains("FormField(\"Name\", text: $name, contentType: .name, capitalization: .words, identifier: \"family.name\")"))
        #expect(section.contains("Text(\"Birth year\")") && section.contains("Text(\"Choose\")") && section.contains(".accessibilityIdentifier(\"family.birthYear\")"))
        #expect(section.contains("Toggle(\"I can manage this child’s tennis\", isOn: $consent)"))
        #expect(section.contains(".toggleStyle(EPToggleStyle())") && section.contains(".accessibilityIdentifier(\"family.consent\")"))
        #expect(section.contains("Button { submit(with: reader) } label: {") && section.contains("Text(adding ? \"Adding…\" : \"Continue\")") && section.contains(".buttonStyle(EPButtonStyle(role: .primary))") && section.contains(".disabled(adding)") && section.contains(".accessibilityIdentifier(\"family.addJunior\")"))
        #expect(section.contains("AddJuniorInput(name: childName, birthYear: birthYear, guardianConsent: consent)"))
        #expect(section.contains("toasts.success(\"\\(addedFirst.isEmpty ? childName : addedFirst) added.\")"))
        for error in ["Enter the child’s name.", "You already have a child called \\(typedFirst). Use a nickname.", "Choose the birth year.", "Turn this on to add the child."] {
            #expect(section.contains(error), "\(error)")
        }
        #expect(section.contains("error.reason == \"junior_duplicate_name\""))
        #expect(section.contains("Array((current - 17 ... current - 1).reversed())"))
        #expect(section.contains("BirthYearSheet(years: years, selected: year) { year = $0 }"))
        let sheet = Self.section(of: family, from: "struct BirthYearSheet: View {", to: "private struct GenderSheet: View {")
        #expect(sheet.contains("Image(systemName: \"checkmark\")") && sheet.contains(".accessibilityIdentifier(\"family.birthYear.\\(year)\")"))
        let control = Self.source("EPControls.swift")
        let button = Self.section(of: control, from: "struct EPPrimaryButton: View {", to: "struct EPCardDivider: View {")
        #expect(button.contains(".fill(EP.green)") && button.contains("EP.text(.primary, on: .green)") && button.contains(".disabled(!enabled)") && button.contains("EmeraldPearl.Geometry.cardRowHeight"))
    }

    @Test(.enabled(if: SettingsRegroupWiringTests.appSources != nil)) func theDeletePageUsesTheSameGuttersAsTheSettingsCardsAndATightBodyToActionGap() {
        let settings = Self.source("SettingsScreens.swift")
        let screen = Self.section(of: settings, from: "struct DeleteAccountScreen: View {", to: "private struct DeleteAccountSection: View {")
        #expect(screen.contains("ScrollView {") && screen.contains(".padding(.horizontal, EmeraldPearl.Geometry.sheetPadding)") && screen.contains(".padding(.top, 13)") && !screen.contains("Form {"))
        #expect(screen.contains("VStack(spacing: 0) {") && screen.contains("AccountPageHeader(title: \"Delete account\", back: { navigator.pop() }, backId: \"account.delete.back\")") && screen.contains(".navigationBarBackButtonHidden(true)") && screen.contains(".toolbar(.hidden, for: .navigationBar)"))
        let section = Self.section(of: settings, from: "private struct DeleteAccountSection: View {", to: "struct PublicPageEditScreen: View {")
        #expect(section.contains("VStack(alignment: .leading, spacing: 14) {") && section.contains(".foregroundStyle(EP.text(.primary, on: .white))"))
    }

    @Test(.enabled(if: SettingsRegroupWiringTests.appSources != nil)) func thePlainRowIconsAreInkWhileDestructiveStaysRed() {
        let control = Self.source("EPControls.swift")
        let label = Self.section(of: control, from: "struct EPRowLabel<Trailing: View>: View {", to: "extension EPRowLabel where Trailing == EmptyView {")
        #expect(label.contains("tint: role == .destructive ? EP.red : (iconStyle == .plain ? EP.iconPlain : EP.green)"))
    }

    @Test(.enabled(if: SettingsRegroupWiringTests.appSources != nil)) func theMeRowHeightFollowsTheRowMinimumNotTheAvatarColumnAndTheAddAChildCardIsCompact() {
        let control = Self.source("EPControls.swift")
        let slot = Self.section(of: control, from: "struct EPIconSlot: View {", to: "struct EPRowLabel<Trailing: View>: View {")
        #expect(slot.contains(".frame(width: size, height: glyphSize ?? EmeraldPearl.Geometry.plainIconSize, alignment: alignment)"), "the plain slot is as tall as its glyph, so the row minimum governs")
        let heading = Self.section(of: control, from: "struct EPCardHeading: View {", to: "struct EPFormRow<Content: View>: View {")
        #expect(heading.contains("EPSectionHeading(title, tracking: EmeraldPearl.Geometry.headingTracking)") && heading.contains("first ? EmeraldPearl.Geometry.firstHeadingTop : EmeraldPearl.Geometry.headingTop") && heading.contains(".padding(.bottom, EmeraldPearl.Geometry.headingBottom)"))
        let formRow = Self.section(of: control, from: "struct EPFormRow<Content: View>: View {", to: "struct EPPrimaryButton: View {")
        #expect(formRow.contains("VStack(alignment: .leading, spacing: 8) { content }") && formRow.contains(".padding(.vertical, 8)"))
        let family = Self.source("FamilyScreen.swift")
        let section = Self.section(of: family, from: "private struct AddJuniorSection: View {", to: "struct PlayerProfileForm: View {")
        #expect(section.contains("WhiteCard(rows: [nameRow, yearRow, consentRow], dividerLeading: 16, footer: AnyView(continueButton(reader)), topPadding: 16)") && !section.contains("safeAreaInset") && !section.contains("overlay(alignment: .bottom)"), "the primary action stays in the normal scroll flow")
    }
}
