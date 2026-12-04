import Foundation
import Testing
@testable import VamoKit

struct CalendarMountedWiringTests {
    static let appSources: URL? = {
        var directory = URL(fileURLWithPath: #filePath)
        for _ in 0..<4 { directory.deleteLastPathComponent() }
        let candidate = directory.appendingPathComponent("Vamoverse", isDirectory: true)
        return FileManager.default.fileExists(atPath: candidate.appendingPathComponent("CalendarDayGrid.swift").path) ? candidate : nil
    }()

    private static func source(_ name: String) -> String {
        guard let root = appSources else { return "" }
        return (try? String(contentsOf: root.appendingPathComponent(name), encoding: .utf8)) ?? ""
    }

    private static func section(of text: String, from start: String, to end: String) -> String {
        guard let from = text.range(of: start), let to = text.range(of: end, range: from.upperBound..<text.endIndex) else { return "" }
        return String(text[from.lowerBound..<to.lowerBound])
    }

    @Test func theAppSourceAnchorIsPresentWhenTheVerificationRunRequiresIt() {
        let required = ProcessInfo.processInfo.environment["VAMO_REQUIRE_APP_SOURCES"] == "1"
        let present = Self.appSources != nil
        print("CALENDAR WIRING gate: required=\(required) appSourcesPresent=\(present)")
        #expect(present || !required)
    }

    @Test(.enabled(if: CalendarMountedWiringTests.appSources != nil)) func theMountedDayIsDefaultOffAndReadsOnlyThroughTheModelWithAListFallback() {
        let screen = Self.source("CalendarDayGrid.swift")
        let coach = Self.source("CoachCalendar.swift")
        let flagDefaultOff = screen.contains("static var enabled: Bool { UserDefaults.standard.bool(forKey: key) }")
        let routedOnlyWhenOn = coach.contains("} else if CalendarGridFlag.enabled {\n                CalendarDayGridScreen(date: today)")
        let otherRoutesKept = coach.contains("CalendarWeeksList(today: today, setup: $setup)") && coach.contains("TodayAndTomorrow(today: today, setup: $setup)")
        let usesModelRender = screen.contains("switch model.renderDay(date) {") && screen.contains("case .useList:\n            fallbackList")
        let gutterRefusalFallsBack = screen.contains("GutterLabels.labels(for: layout.layout.rows, timeZoneId: layout.timezone)") && screen.contains("} else {\n                fallbackList")
        let noUncheckedLayout = !screen.contains("DayGridLayout.make(") && !screen.contains("DayGridLayout.build(") && !screen.contains("CalendarDaySession")
        #expect(flagDefaultOff)
        #expect(routedOnlyWhenOn)
        #expect(otherRoutesKept)
        #expect(usesModelRender)
        #expect(gutterRefusalFallsBack)
        #expect(noUncheckedLayout)
    }

    @Test(.enabled(if: CalendarMountedWiringTests.appSources != nil)) func everyWriteGoesThroughTheWriteSessionOnceAndARefusalOnlyRereadsNeverRetriesOrRetargets() {
        let screen = Self.source("CalendarDayGrid.swift")
        let submit = Self.section(of: screen, from: "private func submit() async {", to: "private var sheetBinding")
        let beginsThroughSession = submit.contains("write.begin(form: &working, model: model, scope: scope)")
        let finishesThroughSession = submit.contains("write.finish(begun.ticket, result: result, current: scope, cancelled: Task.isCancelled, form: &updated, model: &model)")
        let addEditRemove = submit.contains(".availabilityAdd") && submit.contains(".availabilityEdit") && submit.contains(".availabilityRemove")
        let singleSend = submit.components(separatedBy: "session.api.run(.availability").count - 1 == 3
        let refusedRereads = submit.contains("case .refused:\\n            await fetch(scope, role: role)") || submit.contains("case .refused:\n            await fetch(scope, role: role)")
        let noRetry = !submit.contains("await submit()") && !submit.contains("while ")
        let noRetargetOnRefusal = !submit.contains("reselect(")
        let reselectOnlyFromTaps = screen.components(separatedBy: "reselect(targeting:").count - 1 == 2
        #expect(beginsThroughSession)
        #expect(finishesThroughSession)
        #expect(addEditRemove)
        #expect(singleSend)
        #expect(refusedRereads)
        #expect(noRetry)
        #expect(noRetargetOnRefusal)
        #expect(reselectOnlyFromTaps)
    }

    @Test(.enabled(if: CalendarMountedWiringTests.appSources != nil)) func theSheetKeepsTheDraftOnRefusalAndTheStaleStateNeedsAnExplicitTapOnTheRightKind() {
        let screen = Self.source("CalendarDayGrid.swift")
        let slot = Self.section(of: screen, from: "private func slotTapped(", to: "private func availableTapped(")
        let available = Self.section(of: screen, from: "private func availableTapped(", to: "private func openMake(")
        let slotNeedsMakeAndStale = slot.contains("current.kind == .make, current.phase == .staleNeedsReselect") && slot.contains("form?.reselect(targeting: fresh, target: nil)")
        let availableNeedsEditOrRemoveAndStale = available.contains("current.kind != .make, current.phase == .staleNeedsReselect") && available.contains("CalendarForm.target(of: entry)")
        let sheetFollowsTheReselectedBlock = screen.contains("if let target = effectiveTarget() {") && Self.section(of: screen, from: "private func effectiveTarget() -> GridTarget? {", to: "private func routeToWhatIOffer()").contains("current.kind != .make, let reselected = current.target")
        let refusalNeverClearsTheForm = !Self.section(of: screen, from: "private func submit() async {", to: "private var sheetBinding").contains("form = nil")
        let closesOnlyOnApplied = Self.section(of: screen, from: "case .applied:", to: "case .refused:").contains("closeSheet()")
        let sheetBackgroundInteractive = screen.contains(".presentationBackgroundInteraction(.enabled(upThrough: .medium))")
        let reselectKeepsTheBlocksReachable = screen.contains(".presentationDetents(awaitingReselect ? [.medium] : [.medium, .large], selection: $sheetDetent)")
            && screen.contains("current.kind != .make && current.phase == .staleNeedsReselect")
            && screen.contains(".onChange(of: awaitingReselect) { _, waiting in\n            if waiting { sheetDetent = .medium }\n        }")
        #expect(slotNeedsMakeAndStale)
        #expect(availableNeedsEditOrRemoveAndStale)
        #expect(sheetFollowsTheReselectedBlock)
        #expect(refusalNeverClearsTheForm)
        #expect(closesOnlyOnApplied)
        #expect(sheetBackgroundInteractive)
        #expect(reselectKeepsTheBlocksReachable)
    }

    @Test(.enabled(if: CalendarMountedWiringTests.appSources != nil)) func theFormShowsOnlyServerTextAndNoWriteControlWhenTheModelHidesIt() {
        let sheet = Self.source("CalendarAvailabilitySheet.swift")
        let screen = Self.source("CalendarDayGrid.swift")
        let inlineIsServerMessage = sheet.contains("form.errors[.start]?.message") && sheet.contains("form.errors[.end]?.message") && sheet.contains("form.errors[.court]?.message") && sheet.contains("form.errors[.recurrence]?.message")
        let formLevelIsServerMessage = sheet.contains("if let message = form.formError {")
        let saveGatedByModel = sheet.contains(".disabled(form.saveBlock(controls: layout.controls) != nil)")
        let editRemoveGated = sheet.contains("if layout.controls.edit == .enabled {") && sheet.contains("if layout.controls.remove == .enabled {")
        let makeGated = screen.contains("if createEnabled(layout) {\n            actions.append(DayGridMenuAction(id: \"make\"")
        let routesToOfferViaSetupStep = screen.contains("AppLink.parse(\"/me/prices\")")
        #expect(inlineIsServerMessage)
        #expect(formLevelIsServerMessage)
        #expect(saveGatedByModel)
        #expect(editRemoveGated)
        #expect(makeGated)
        #expect(routesToOfferViaSetupStep)
    }
}
