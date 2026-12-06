import Foundation
import Testing
@testable import VamoKit

struct PlayerProfileFormAutosaveWiringTests {
    private static let appSources: URL? = {
        var directory = URL(fileURLWithPath: #filePath)
        for _ in 0..<4 { directory.deleteLastPathComponent() }
        let candidate = directory.appendingPathComponent("Vamoverse", isDirectory: true)
        return FileManager.default.fileExists(atPath: candidate.appendingPathComponent("FamilyScreen.swift").path) ? candidate : nil
    }()

    private static func source(_ name: String) -> String {
        guard let root = appSources else { return "" }
        return (try? String(contentsOf: root.appendingPathComponent(name), encoding: .utf8)) ?? ""
    }

    private static func count(of needle: String, in text: String) -> Int { text.components(separatedBy: needle).count - 1 }

    private static func form() -> String {
        let family = source("FamilyScreen.swift")
        guard let start = family.range(of: "struct PlayerProfileForm: View {"), let end = family.range(of: "struct GenderPicker: View {") else { return "" }
        return String(family[start.lowerBound..<end.lowerBound])
    }

    private static func section(of text: String, from start: String, to end: String) -> String {
        guard let from = text.range(of: start), let to = text.range(of: end, range: from.upperBound..<text.endIndex) else { return "" }
        return String(text[from.lowerBound..<to.lowerBound])
    }

    @Test(.enabled(if: PlayerProfileFormAutosaveWiringTests.appSources != nil)) func theInitKeepsItsLabelsAndGainsOnlyADefaultedAutosaveFlagBeforeSaved() {
        let form = Self.form()
        #expect(!form.isEmpty)
        #expect(form.hasPrefix("struct PlayerProfileForm: View {\n    let player: Player\n    var showName = false\n    var hidesRatingPromptWhenLevelSet = false\n    var autosave = false\n    let saved: @MainActor () async -> Void\n"))
        #expect(Self.count(of: "var autosave = false", in: form) == 1)
    }

    @Test(.enabled(if: PlayerProfileFormAutosaveWiringTests.appSources != nil)) func everyOtherCallerKeepsItsManualSaveAndItsContinueStepUnchanged() {
        #expect(Self.source("EventSignup.swift").contains("Form { PlayerProfileForm(player: player) { addingLevel = nil; await refresh() } }"))
        #expect(Self.source("SessionScreen.swift").contains("Form { PlayerProfileForm(player: player, showName: false) { addingLevel = nil; await reload() } }"))
        #expect(Self.source("FamilyScreen.swift").contains("PlayerProfileForm(player: junior, showName: true, hidesRatingPromptWhenLevelSet: true, saved: reload)"))
        for name in ["EventSignup.swift", "SessionScreen.swift", "FamilyScreen.swift"] {
            let text = Self.source(name)
            #expect(Self.count(of: "autosave: true", in: text) == 0 && Self.count(of: "autosave:", in: text) == 0, "\(name)")
        }
        #expect(Self.count(of: "PlayerProfileForm(", in: Self.source("EventSignup.swift")) == 1 && Self.count(of: "PlayerProfileForm(", in: Self.source("SessionScreen.swift")) == 1)
    }

    @Test(.enabled(if: PlayerProfileFormAutosaveWiringTests.appSources != nil)) func theManualSaveButtonAndTheManualSaveFunctionAreUnchanged() {
        let form = Self.form()
        #expect(form.contains("            if autosave {\n                autosaveStatus\n            } else {\n                Button(saving ? \"Saving…\" : \"Save\", action: save).disabled(saving).transaction { $0.animation = nil }\n            }\n"))
        #expect(Self.count(of: "Button(saving ?", in: form) == 1)
        #expect(Self.count(of: ".playersUpdate", in: form) == 1 && Self.count(of: "toasts.success(\"Profile saved\")", in: form) == 1)
        #expect(form.contains("    private func save() {\n        saving = true\n        Task {\n            defer { saving = false }\n            let input = UpdatePlayerInput(\n"))
        #expect(form.contains("if await perform(session, toasts, { () async throws(APIError) in try await session.api.run(.playersUpdate, input) }) != nil {\n                toasts.success(\"Profile saved\")\n                await saved()\n            }"))
    }

    @Test(.enabled(if: PlayerProfileFormAutosaveWiringTests.appSources != nil)) func everyTextFieldSavesOnBlurOrDoneAndEverySelectSavesOnChangeThroughTheSameRequest() {
        let form = Self.form()
        #expect(form.contains("if showName { FormField(\"Name\", text: $name, onEnd: committing(.displayName)) }"))
        for (label, saves) in [("NTRP", "ntrp"), ("UTR singles", "utrSingles"), ("UTR doubles", "utrDoubles"), ("WTN", "wtn")] {
            #expect(form.contains("field(\"\(label)\"") && form.contains("saves: .\(saves))"), "\(label)")
        }
        #expect(form.contains("field(\"UTR profile number (optional)\", $utrProfileId, keyboard: .numberPad, saves: .utrProfileId,"))
        #expect(form.contains("FormField(label, text: text, prompt: prompt, keyboard: keyboard, hint: hint, onEnd: committing(saves))"))
        #expect(Self.count(of: "saves: .", in: form) == 5 && Self.count(of: "onEnd:", in: form) == 2)
        #expect(form.contains(".onChange(of: birthDate) { _, _ in request(.birthDate) }") && form.contains(".onChange(of: gender) { _, _ in request(.gender) }") && form.contains(".onChange(of: tier) { _, _ in request(.tier) }"))
        #expect(Self.count(of: "request(.", in: form) == 3 && Self.count(of: "committing(", in: form) == 3)
        #expect(form.contains("    private func committing(_ field: PlayerProfileField) -> (@MainActor () -> Void)? {\n        autosave ? { request(field) } : nil\n    }"))
        #expect(!form.contains("onSubmit") && !form.contains("Timer") && !form.contains("asyncAfter") && !form.contains("Task.sleep") && !form.contains("debounce"))
    }

    @Test(.enabled(if: PlayerProfileFormAutosaveWiringTests.appSources != nil)) func theAutosavePathSendsOnlyTheSparsePatchOneWriteAtATimeWithInlineFeedbackAndNoToast() {
        let form = Self.form()
        let drain = Self.section(of: form, from: "    private func drain() async {", to: "    @ViewBuilder private var autosaveStatus")
        #expect(!drain.isEmpty)
        #expect(Self.count(of: ".playersPatch", in: form) == 1 && drain.contains("try await session.api.run(.playersPatch, write.patch)"))
        #expect(drain.contains("while let write = autosaveState?.begin(draft: currentValues()) {"))
        #expect(drain.contains("session.handle(error)") && !drain.contains("toasts") && !drain.contains("perform("))
        #expect(drain.contains("if let update = autosaveState?.succeeded(write, authoritative: PlayerProfileValues(player: result), current: currentValues()) { apply(update) }"))
        #expect(drain.contains("if let update = autosaveState?.failed(write, error: error, current: currentValues()) { apply(update) }"))
        #expect(drain.contains("if !PlayerProfileAutosave.isRejection(error) { changed = true }"))
        #expect(drain.contains("        if changed {\n            session.dataChanged()\n            await saved()\n        }"))
        #expect(Self.count(of: "await saved()", in: form) == 2 && Self.count(of: "session.dataChanged()", in: form) == 1)
        let request = Self.section(of: form, from: "    private func request(_ field: PlayerProfileField) {", to: "    private func apply(")
        #expect(request.contains("guard autosave, autosaveState != nil else { return }\n        autosaveState?.request(field)\n        Task { await drain() }"))
        #expect(!form.contains("autosaveState = PlayerProfileAutosave(player:") || Self.count(of: "autosaveState = PlayerProfileAutosave(player: player, showsName: showName)", in: form) == 1)
        #expect(form.contains("        if autosave { autosaveState = PlayerProfileAutosave(player: player, showsName: showName) }\n"))
    }

    @Test(.enabled(if: PlayerProfileFormAutosaveWiringTests.appSources != nil)) func aReloadAdoptsOnlyCleanFieldsAndTheQuietStatusIsInlineWithItsIdentifiers() {
        let form = Self.form()
        #expect(form.contains(".onChange(of: player) { _, fresh in adopt(fresh) }"))
        #expect(form.contains("        guard autosave else { return }\n        for update in autosaveState?.adopt(fresh, current: currentValues()) ?? [] { apply(update) }"))
        #expect(form.contains(".onChange(of: currentValues()) { _, _ in\n            if suppressEdit { suppressEdit = false } else { autosaveState?.edited() }\n        }"))
        #expect(form.contains("guard currentValues()[update.field] != update.value else { return }\n        suppressEdit = true"))
        for (state, identifier) in [("Saving…", "profile.autosave.saving"), ("Saved", "profile.autosave.saved")] {
            #expect(form.contains("Text(\"\(state)\").font(.caption).foregroundStyle(.secondary).accessibilityIdentifier(\"\(identifier)\")"), "\(state)")
        }
        #expect(form.contains("Text(message).font(.caption).foregroundStyle(.red).fixedSize(horizontal: false, vertical: true).accessibilityIdentifier(\"profile.autosave.error\")"))
        #expect(Self.count(of: "Saved\"", in: form) == 1)
    }

    @Test(.enabled(if: PlayerProfileFormAutosaveWiringTests.appSources != nil)) func leavingThePageFlushesUnsavedFieldsThroughTheSameQueueOnlyInAutosaveMode() {
        let form = Self.form()
        #expect(form.contains("        .onDisappear(perform: flush)\n"))
        let flush = Self.section(of: form, from: "    private func flush() {", to: "    private func apply(")
        #expect(flush.contains("guard autosave, let pending = autosaveState?.unsaved(draft: currentValues()), !pending.isEmpty else { return }\n        for field in pending { autosaveState?.request(field) }\n        Task { await drain() }"))
        #expect(Self.count(of: ".onDisappear", in: form) == 1 && Self.count(of: "private func flush()", in: form) == 1)
    }

    @Test(.enabled(if: PlayerProfileFormAutosaveWiringTests.appSources != nil)) func nothingOutsideThePlayerProfileFormChangedInFamilyScreenAndTheSharedFilesAreUntouched() {
        let family = Self.source("FamilyScreen.swift")
        let outside = family.replacingOccurrences(of: Self.form(), with: "")
        #expect(!outside.contains("autosave") && !outside.contains("playersPatch") && !outside.contains("PlayerProfileAutosave"))
        for name in ["Components.swift", "SessionStore.swift", "EventSignup.swift", "SessionScreen.swift"] {
            let text = Self.source(name)
            #expect(!text.contains("playersPatch") && !text.contains("PlayerProfileAutosave"), "\(name)")
        }
        #expect(!Self.source("EventSignup.swift").contains("autosave") && !Self.source("SessionScreen.swift").contains("autosave"))
    }
}
