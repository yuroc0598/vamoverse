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
        #expect(Self.source("JuniorEditScreen.swift").contains("PlayerProfileForm(player: junior, showName: true, hidesRatingPromptWhenLevelSet: true, saved: saved)"))
        for name in ["EventSignup.swift", "SessionScreen.swift", "JuniorEditScreen.swift"] {
            let text = Self.source(name)
            #expect(Self.count(of: "autosave: true", in: text) == 0 && Self.count(of: "autosave:", in: text) == 0, "\(name)")
        }
        #expect(Self.count(of: "PlayerProfileForm(", in: Self.source("EventSignup.swift")) == 1 && Self.count(of: "PlayerProfileForm(", in: Self.source("SessionScreen.swift")) == 1)
    }

    @Test(.enabled(if: PlayerProfileFormAutosaveWiringTests.appSources != nil)) func theManualSaveButtonAndTheManualSaveFunctionAreUnchanged() {
        let form = Self.form()
        #expect(form.contains("            if autosave {\n                autosaveStatus\n            } else {\n                Button(saving ? \"Saving…\" : \"Save\", action: save).disabled(saving).transaction { $0.animation = nil }\n            }\n"))
        #expect(Self.count(of: "Button(saving ?", in: form) == 1)
        #expect(Self.count(of: ".updatePlayer", in: form) == 1 && Self.count(of: ".patchPlayer", in: form) == 1 && Self.count(of: "toasts.success(\"Profile saved\")", in: form) == 1)
        #expect(form.contains("    private func save() {\n        saving = true\n        Task {\n            defer { saving = false }\n            let input = UpdatePlayerInput(\n"))
        #expect(form.contains("if await perform(session, toasts, { () async throws(APIError) in try await session.api.run(.updatePlayer, input) }) != nil {\n                toasts.success(\"Profile saved\")\n                await saved()\n            }"))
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
        #expect(form.contains("    private func committing(_ field: PlayerProfileField) -> (@MainActor () -> Void)? {\n        guard autosave else { return nil }\n        let commit: @MainActor () -> Void = { request(field) }\n        return commit\n    }"))
        #expect(!form.contains("onSubmit") && !form.contains("Timer") && !form.contains("asyncAfter") && !form.contains("Task.sleep") && !form.contains("debounce"))
    }

    @Test(.enabled(if: PlayerProfileFormAutosaveWiringTests.appSources != nil)) func theAutosavePathSendsOnlyTheSparsePatchOneWriteAtATimeWithInlineFeedbackAndNoToast() {
        let form = Self.form()
        let drain = Self.section(of: form, from: "    private func drain() async {", to: "    @ViewBuilder private var autosaveStatus")
        #expect(!drain.isEmpty)
        #expect(drain.contains("let result = try await v1Bound({ try await api.run(.patchPlayer, write.patch) }, stillCurrent: stillCurrent)"))
        #expect(drain.contains("while let write = autosaveState?.begin(draft: currentValues(), current: live()) {"))
        #expect(!drain.contains("toasts") && !drain.contains("perform(") && !drain.contains("session.api.run(") && !drain.contains("api.run("))
        #expect(drain.contains("if let update = autosaveState?.succeeded(write, authoritative: PlayerProfileValues(player: result), current: currentValues(), scope: live()) { apply(update) }"))
        #expect(drain.contains("switch autosaveState?.failed(write, error: error, current: currentValues(), scope: live()) {"))
        #expect(drain.contains("                case .reverted(let update)?:\n                    if let update { apply(update) }\n                    changed = true\n"))
        #expect(drain.contains("                case .kept?, .discarded?, nil:\n                    break\n"))
        #expect(drain.contains("        if changed, autosaveState?.isStale == false, autosaveState?.scope.accepts(live()) == true {\n            session.dataChanged()\n            await saved()\n        }"))
        #expect(Self.count(of: "await saved()", in: form) == 2 && Self.count(of: "session.dataChanged()", in: form) == 1)
        let request = Self.section(of: form, from: "    private func request(_ field: PlayerProfileField) {", to: "    private func apply(")
        #expect(request.contains("guard autosave, autosaveState != nil else { return }\n        autosaveState?.request(field, current: liveScope())\n        Task { await drain() }"))
        #expect(Self.count(of: "autosaveState = PlayerProfileAutosave(player: player, showsName: showName, scope: liveScope())", in: form) == 1)
        #expect(form.contains("        if autosave { autosaveState = PlayerProfileAutosave(player: player, showsName: showName, scope: liveScope()) }\n"))
    }

    @Test(.enabled(if: PlayerProfileFormAutosaveWiringTests.appSources != nil)) func everySendAndReadIsBoundToTheScopeCapturedWhenTheFormLoadedAndAStaleResultOrErrorIsDiscarded() {
        let form = Self.form()
        let drain = Self.section(of: form, from: "    private func drain() async {", to: "    @ViewBuilder private var autosaveStatus")
        #expect(form.contains("    private func liveScope() -> PlayerProfileScope {\n        PlayerProfileScope.live(userId: session.account?.userId, playerId: player.id, signInGeneration: session.signInGeneration, confirmedGeneration: session.confirmedGeneration)\n    }"))
        #expect(drain.contains("        let session = session\n        let playerId = player.id\n        let live: @MainActor () -> PlayerProfileScope = {\n            PlayerProfileScope.live(userId: session.account?.userId, playerId: playerId, signInGeneration: session.signInGeneration, confirmedGeneration: session.confirmedGeneration)\n        }\n"))
        #expect(drain.contains("        guard let started = autosaveState?.scope else { return }\n        let stillCurrent: @Sendable () async -> Bool = { await MainActor.run { started.accepts(live()) } }\n        let api = session.api\n"))
        #expect(Self.count(of: "v1Bound(", in: drain) == 2 && Self.count(of: "stillCurrent: stillCurrent", in: drain) == 2)
        let catchBlock = Self.section(of: drain, from: "            } catch {\n", to: "                switch autosaveState?.failed(")
        #expect(catchBlock.contains("                if error.isSuperseded {\n                    autosaveState?.notSent(write, scope: live())\n                    continue\n                }\n                guard started.accepts(live()) else { break }\n                session.handle(error)\n"))
        #expect(Self.count(of: "session.handle(error)", in: form) == 1)
        let stale = catchBlock.range(of: "guard started.accepts(live()) else { break }")?.lowerBound
        let handle = catchBlock.range(of: "session.handle(error)")?.lowerBound
        #expect(stale != nil && handle != nil && stale! < handle!)
        #expect(drain.contains("                case .reconcile?:\n                    let fresh: [Player]? = try? await v1Bound({ () async throws(APIError) -> [Player] in try await api.allPages(.listPlayers, NoInput()) }, stillCurrent: stillCurrent)\n                    let authoritative = fresh?.first { $0.id == playerId }.map { PlayerProfileValues(player: $0) }\n                    let outcome = autosaveState?.reconciled(write, authoritative: authoritative, current: currentValues(), scope: live())\n                    if let update = outcome?.update { apply(update) }\n                    if outcome?.landed != nil { changed = true }\n"))
        #expect(Self.count(of: ".listPlayers", in: form) == 2 && !form.contains("session.api.run(.listPlayers") && !form.contains("api.run(.listPlayers"))
        #expect(!drain.contains(".updatePlayer, write.patch)") && !drain.contains("retry") && !drain.contains("again"))
    }

    @Test(.enabled(if: PlayerProfileFormAutosaveWiringTests.appSources != nil)) func aReloadAdoptsOnlyCleanFieldsAndTheQuietStatusIsInlineWithItsIdentifiers() {
        let form = Self.form()
        #expect(form.contains(".onChange(of: player) { _, fresh in adopt(fresh) }"))
        #expect(form.contains("        guard autosave else { return }\n        for update in autosaveState?.adopt(fresh, current: currentValues(), scope: liveScope()) ?? [] { apply(update) }"))
        #expect(form.contains(".onChange(of: currentValues()) { _, _ in\n            if suppressEdit { suppressEdit = false } else { autosaveState?.edited() }\n        }"))
        #expect(form.contains("guard currentValues()[update.field] != update.value else { return }\n        suppressEdit = true"))
        for (state, identifier) in [("Saving…", "profile.autosave.saving"), ("Saved", "profile.autosave.saved")] {
            #expect(form.contains("Text(\"\(state)\").font(.caption).foregroundStyle(SagePaint.secondaryText).accessibilityIdentifier(\"\(identifier)\")"), "\(state)")
        }
        #expect(form.contains("Text(message).font(.caption).foregroundStyle(SagePaint.error).fixedSize(horizontal: false, vertical: true).accessibilityIdentifier(\"profile.autosave.error\")"))
        #expect(Self.count(of: "Saved\"", in: form) == 1)
    }

    @Test(.enabled(if: PlayerProfileFormAutosaveWiringTests.appSources != nil)) func leavingThePageFlushesUnsavedFieldsThroughTheSameQueueOnlyInAutosaveMode() {
        let form = Self.form()
        #expect(form.contains("        .onDisappear(perform: flush)\n"))
        let flush = Self.section(of: form, from: "    private func flush() {", to: "    private func apply(")
        #expect(flush.contains("guard autosave, let pending = autosaveState?.unsaved(draft: currentValues(), scope: liveScope()), !pending.isEmpty else { return }\n        for field in pending { autosaveState?.request(field, current: liveScope()) }\n        Task { await drain() }"))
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
