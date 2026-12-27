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

    @Test(.enabled(if: CalendarMountedWiringTests.appSources != nil)) func theMountedGridMountsOnceWithoutAFlagAndReadsOnlyThroughTheModelWithListFallbacks() {
        let screen = Self.source("CalendarDayGrid.swift")
        let coach = Self.source("CoachCalendar.swift")
        let noFlag = !screen.contains("CalendarGridFlag") && !screen.contains("VamoCalendarGrid") && !coach.contains("CalendarGridFlag")
        let body = Self.section(of: Self.section(of: coach, from: "struct CoachCalendarScreen: View {", to: "struct CalendarWeekScreen: View {"), from: "    var body: some View {", to: "        .overlay(alignment: .topTrailing)")
        let dayAndWeek = body.range(of: "case .day, .week:").map { String(body[$0.upperBound...]) } ?? ""
        let onlyTheTabDecides = !dayAndWeek.replacingOccurrences(of: "if read != .loading", with: "").contains("if ")
        let mountedUnconditionally = body.contains("coachHeader") && body.contains("EPSegmented(selection: selection,") && onlyTheTabDecides && ["CoachScopeHost(sides: sides, choice: $gridChoice)", "CalendarDayGridScreen(date: tab == .week ? CalendarDates.startOfWeek(current) : (dayDate ?? today), view: tab == .week ? .week : .day,", "onSides: { read in if read != .loading { sides = read } }"].allSatisfy { dayAndWeek.contains($0) }
        let oneMount = coach.components(separatedBy: "CalendarDayGridScreen(").count - 1 == 1
        let legacyListsGone = !coach.contains("TodayAndTomorrow") && !coach.contains("CalendarWeeksList") && !coach.contains("WeekCard")
        let dayThroughModel = screen.contains("switch model.renderDay(date) {") && screen.contains("case .useList:\n            fallbackList")
        let weekThroughModel = screen.contains("switch model.renderWeek() {") && screen.contains("case .useList:\n            weekFallbackList")
        let gutterRefusalFallsBack = screen.contains("GutterLabels.labels(for: layout.layout.rows, timeZoneId: layout.timezone)") && screen.contains("} else {\n                fallbackList")
        let noUncheckedLayout = !screen.contains("DayGridLayout.make(") && !screen.contains("DayGridLayout.build(") && !screen.contains("CalendarDaySession") && !screen.contains("WeekGridLayout.make(")
        #expect(noFlag)
        #expect(mountedUnconditionally)
        #expect(!dayAndWeek.isEmpty)
        #expect(oneMount)
        #expect(legacyListsGone)
        #expect(dayThroughModel)
        #expect(weekThroughModel)
        #expect(gutterRefusalFallsBack)
        #expect(noUncheckedLayout)
    }

    @Test(.enabled(if: CalendarMountedWiringTests.appSources != nil)) func theWeekIsDrawnFromTheModelWithOneSharedGutterAndSevenStaticColumns() {
        let screen = Self.source("CalendarDayGrid.swift")
        let week = Self.section(of: screen, from: "struct WeekGridCanvas: View {", to: "struct CalendarDayGridScreen: View {")
        let sharedGutterWithStaticColumns = week.contains("gutterColumn") && !week.contains("ScrollView(.horizontal")
        let oneColumnPerModelColumn = week.contains("ForEach(week.columns) { column in columnView(column, width: columnWidth) }")
        let gutterFromModel = week.contains("ForEach(week.gutter, id: \\.wallMinute) { row in")
        let slotsFromModel = week.contains("if slot.free, slot.instants.count == 1, let start = slot.instants.first {")
        let controlsFromModel = week.contains("let canCreate = coachScope.editable && (column.day.controls.create == .enabled") && week.contains("let canChange = coachScope.editable && (column.day.controls.edit == .enabled || column.day.controls.remove == .enabled)")
        let sharedEntryView = week.contains("GridEntryView(entry: weekEntry.entry")
        #expect(sharedGutterWithStaticColumns)
        #expect(oneColumnPerModelColumn)
        #expect(gutterFromModel)
        #expect(slotsFromModel)
        #expect(controlsFromModel)
        #expect(sharedEntryView)
    }

    @Test(.enabled(if: CalendarMountedWiringTests.appSources != nil)) func everyWriteGoesThroughTheWriteSessionOnceAndARefusalOnlyRereadsNeverRetriesOrRetargets() {
        let screen = Self.source("CalendarDayGrid.swift")
        let submit = Self.section(of: screen, from: "private func submit() async {", to: "private var sheetBinding")
        let beginsThroughSession = submit.contains("write.begin(form: &working, model: model, scope: scope)")
        let finishesThroughSession = submit.contains("write.finish(begun.ticket, result: result, current: scope, cancelled: Task.isCancelled, form: &updated, model: &model)")
        let addEditRemove = submit.contains(".addAvailability") && submit.contains(".editAvailability") && submit.contains(".removeAvailability") && submit.contains(".blockTime")
        let singleSend = submit.components(separatedBy: "session.api.run(").count - 1 == 4 && [".addAvailability, input)", ".editAvailability, input)", ".removeAvailability, input)", ".blockTime, input)"].allSatisfy { submit.components(separatedBy: $0).count - 1 == 1 }
        let refusedRereads = submit.contains("case .refused:\n            await fetch(scope, role: role)")
        let failedRereadsToo = submit.contains("case .failed(let error):\n            session.handle(error)\n            await fetch(scope, role: role)")
        let everyOutcomeThatMayHaveCommittedRereads = submit.components(separatedBy: "await fetch(scope, role: role)").count - 1 == 3
        let noRetry = !submit.contains("await submit()") && !submit.contains("while ")
        let noRetargetOnRefusal = !submit.contains("reselect(")
        let reselectOnlyFromAnExplicitAvailableTap = screen.components(separatedBy: "reselect(targeting:").count - 1 == 1
        #expect(beginsThroughSession)
        #expect(finishesThroughSession)
        #expect(addEditRemove)
        #expect(singleSend)
        #expect(refusedRereads)
        #expect(failedRereadsToo)
        #expect(everyOutcomeThatMayHaveCommittedRereads)
        #expect(noRetry)
        #expect(noRetargetOnRefusal)
        #expect(reselectOnlyFromAnExplicitAvailableTap)
    }

    @Test(.enabled(if: CalendarMountedWiringTests.appSources != nil)) func aStaleAddIsRefreshedByTheModelAndNeverNeedsAReselectionWhileEditAndRemoveNeedAnExplicitAvailableTap() {
        let screen = Self.source("CalendarDayGrid.swift")
        let slot = Self.section(of: screen, from: "private func slotTapped(", to: "private func availableTapped(")
        let available = Self.section(of: screen, from: "private func availableTapped(", to: "private func openMake()")
        let refresh = Self.section(of: screen, from: "private func refreshDraft() {", to: "private func submit() async {")
        let slotNeverReselects = !slot.contains("reselect") && slot.contains("selection.openMenu(on: target, scope: scope, current: scope)")
        let availableNeedsEditOrRemoveAndStale = available.contains("current.kind == .edit || current.kind == .remove, current.phase == .staleNeedsReselect") && available.contains("CalendarForm.target(of: entry)")
        let refreshIsModelOwnedAndAddOnly = refresh.contains("guard var working = form, working.kind == .make || working.kind == .block else { return }") && refresh.contains("working.refresh(layout: layout(for: working.date), scope: scope)")
        let refreshAfterEveryRereadAndEdit = screen.contains("        refreshDraft()\n    }\n\n    private func load() async {") && screen.contains(".onChange(of: form?.start) { _, _ in refreshDraft() }") && screen.contains(".onChange(of: form?.end) { _, _ in refreshDraft() }")
        let neverSubmitsFromRefresh = !refresh.contains("submit")
        let makeUsesTheModelDefault = screen.contains("form = CalendarForm.make(date: day, startingAt: target.start, layout: layout, targeting: fresh)")
        #expect(slotNeverReselects)
        #expect(availableNeedsEditOrRemoveAndStale)
        #expect(refreshIsModelOwnedAndAddOnly)
        #expect(refreshAfterEveryRereadAndEdit)
        #expect(neverSubmitsFromRefresh)
        #expect(makeUsesTheModelDefault)
    }

    @Test(.enabled(if: CalendarMountedWiringTests.appSources != nil)) func theSheetKeepsTheDraftAndTheHeldRemoveFormIsReusedAfterAReselectWhileTheBlocksStayReachable() {
        let screen = Self.source("CalendarDayGrid.swift")
        let submit = Self.section(of: screen, from: "private func submit() async {", to: "private var sheetBinding")
        let removal = Self.section(of: screen, from: "private func removeReady(", to: "private func routeToWhatIOffer()")
        let reuse = removal.contains("held.kind == .remove, held.phase == .editing") && removal.contains("held.saveBlock(layout: layout) == nil") && removal.contains("if choice == nil, removeReady(target) {\n            await submit()\n            return\n        }")
        let sheetFollowsTheReselectedBlock = screen.contains("if let target = effectiveTarget() {") && Self.section(of: screen, from: "private func effectiveTarget() -> GridTarget? {", to: "private func refreshDraft()").contains("current.kind == .edit || current.kind == .remove, let reselected = current.target")
        let refusalNeverClearsTheForm = !submit.contains("form = nil")
        let closesOnlyOnApplied = Self.section(of: screen, from: "case .applied:", to: "case .refused:").contains("closeSheet()")
        let backgroundInteractive = screen.contains(".presentationBackgroundInteraction(.enabled(upThrough: .medium))")
        let blocksReachable = screen.contains(".epSheetPresentation(height: 534)")
            && screen.contains("return (current.kind == .edit || current.kind == .remove) && current.phase == .staleNeedsReselect")
            && screen.contains(".onChange(of: awaitingReselect) { _, waiting in\n            if waiting { sheetDetent = .medium }\n        }")
        #expect(reuse)
        #expect(sheetFollowsTheReselectedBlock)
        #expect(refusalNeverClearsTheForm)
        #expect(closesOnlyOnApplied)
        #expect(backgroundInteractive)
        #expect(blocksReachable)
    }

    @Test(.enabled(if: CalendarMountedWiringTests.appSources != nil)) func theFormShowsOnlyServerTextAndNoWriteControlWhenTheModelHidesItAndTheRepeatChoiceIsSpokenBeforeSave() {
        let sheet = Self.source("CalendarAvailabilitySheet.swift")
        let screen = Self.source("CalendarDayGrid.swift")
        let inlineIsServerMessage = sheet.contains("form.errors[.start]?.message") && sheet.contains("form.errors[.end]?.message") && sheet.contains("form.errors[.court]?.message") && sheet.contains("form.errors[.recurrence]?.message")
        let formLevelIsServerMessage = sheet.contains("if let message = form.formError {")
        let saveGatedByModel = sheet.components(separatedBy: ".disabled(form.saveBlock(layout: layout) != nil)").count - 1 == 2
        let editRemoveGated = sheet.contains("if layout.controls.edit == .enabled {") && sheet.contains("if layout.controls.remove == .enabled {")
        let makeGated = screen.contains("if createEnabled(layout) {\n            actions.append(DayGridMenuAction(id: \"make\"")
        let routesToOfferViaSetupStep = screen.contains("AppLink.parse(\"/me/prices\")")
        let repeatSelectionSpoken = sheet.contains(".accessibilityValue(form.repeatChoice == .once ? \"Once\" : \"Every week\")") && sheet.contains("EPSegmented(selection: Binding(get: { form.repeatChoice }, set: { _ = form.setRepeat($0) })")
        let removeUsesHeldFormOnlyWhenReady = sheet.contains("if removeReady || entry?.fragment?.recurrence != .weekly { remove(nil) } else { confirmingRemove = true }")
        #expect(inlineIsServerMessage)
        #expect(formLevelIsServerMessage)
        #expect(saveGatedByModel)
        #expect(editRemoveGated)
        #expect(makeGated)
        #expect(routesToOfferViaSetupStep)
        #expect(repeatSelectionSpoken)
        #expect(removeUsesHeldFormOnlyWhenReady)
    }

    @Test(.enabled(if: CalendarMountedWiringTests.appSources != nil)) func editTimeOpensTheEditorAndStaleSlotsShowTheInlineError() {
        let screen = Self.source("CalendarDayGrid.swift")
        let edit = Self.section(of: screen, from: "private func openEdit(", to: "private func removeReady(")
        let removal = Self.section(of: screen, from: "private func removeTarget(", to: "private func routeToWhatIOffer()")
        let cleared = Self.section(of: screen, from: "private func clearSheetState() {", to: "private func sheetDismissed() {")
        let sheet = Self.source("CalendarAvailabilitySheet.swift")
        let opensTheEditor = edit.contains("let built = CalendarForm.edit(date: day, entry: entry, targeting: fresh)") && edit.contains("form = built") && edit.contains("sheetMode = .edit")
        let staleSlotShowsInlineError = edit.contains("editError = \"This time is no longer there.\"") && edit.contains("editError = nil") && removal.contains("editError = \"This time is no longer there.\"") && cleared.contains("editError = nil")
        let errorReachesTheSummary = screen.contains("editError: editError") && sheet.contains("var editError: String? = nil") && sheet.contains("\"calendar.availableEdit.error\"")
        let noSilentExits = !screen.contains("[diag167]")
        #expect(!edit.isEmpty && !removal.isEmpty && !cleared.isEmpty)
        #expect(opensTheEditor)
        #expect(staleSlotShowsInlineError)
        #expect(errorReachesTheSummary)
        #expect(noSilentExits)
    }

    @Test(.enabled(if: CalendarMountedWiringTests.appSources != nil)) func theSheetFormIsRetainedUntilThePresentationHasEndedForSaveCancelAndInvalidation() {
        let screen = Self.source("CalendarDayGrid.swift")
        let close = Self.section(of: screen, from: "private func closeSheet() {", to: "private func visibleTargets()")
        let dismissed = Self.section(of: screen, from: "private func sheetDismissed() {", to: "private func closeSheet() {")
        let scopeChange = Self.section(of: screen, from: ".onChange(of: scope) { _, current in", to: ".sheet(isPresented: sheetBinding")
        let make = Self.section(of: screen, from: "private func openMake() {", to: "private func openEdit(")
        let available = Self.section(of: screen, from: "private func availableTapped(", to: "private func openMake() {")
        let effective = Self.section(of: screen, from: "private func effectiveTarget() -> GridTarget? {", to: "private func refreshDraft() {")
        let submit = Self.section(of: screen, from: "private func submit() async {", to: "private var sheetBinding")
        let closeKeepsTheFormAndMode = close.contains("selection.finalClose(current: scope)") && close.contains("GridFocus.restoreTarget(original: closed, visible: visibleTargets())") && !close.contains("clearSheetState") && !close.contains("form = nil") && !close.contains("sheetMode")
        let dismissalOwnsTheClearing = screen.contains(".sheet(isPresented: sheetBinding, onDismiss: sheetDismissed) {") && dismissed.contains("guard selection.stage != .sheet else { return }") && dismissed.contains("clearSheetState()")
        let clearedOnlyAfterDismissal = screen.components(separatedBy: "clearSheetState()").count - 1 == 2
        let invalidationDoesNotClear = scopeChange.contains("selection.scopeChanged(current: current)") && scopeChange.contains("model.scopeChanged(current: current)") && !scopeChange.contains("clearSheetState") && !scopeChange.contains("form = nil")
        let targetRetainedForTheDismissal = make.contains("presentedTarget = target") && available.contains("presentedTarget = target") && effective.contains("return selection.target ?? presentedTarget")
        let saveClosesAfterTheRereadOnly = submit.contains("case .applied:\n            await fetch(scope, role: role)\n            if let line = form?.successLine { toasts.success(line) }\n            closeSheet()") && !submit.contains("form = nil") && !submit.contains("clearSheetState")
        let cancelAndSwipeUseTheSamePath = screen.contains("done: { closeSheet() }") && screen.contains("set: { shown in if !shown { closeSheet() } }")
        #expect(closeKeepsTheFormAndMode)
        #expect(dismissalOwnsTheClearing)
        #expect(clearedOnlyAfterDismissal)
        #expect(invalidationDoesNotClear)
        #expect(targetRetainedForTheDismissal)
        #expect(saveClosesAfterTheRereadOnly)
        #expect(cancelAndSwipeUseTheSamePath)
    }

    @Test(.enabled(if: CalendarMountedWiringTests.appSources != nil)) func blockThisTimeIsOfferedOnlyFromAnEmptySlotWhenTheModelEnablesIt() {
        let screen = Self.source("CalendarDayGrid.swift")
        let actions = Self.section(of: screen, from: "private func selectionMenuActions()", to: "private func slotTapped(")
        let open = Self.section(of: screen, from: "private func openBlock() {", to: "private func openEdit(")
        let candidates = Self.section(of: screen, from: "private func candidates(", to: "private func targeting(")
        let week = Self.section(of: screen, from: "struct WeekGridCanvas: View {", to: "struct CalendarDayGridScreen: View {")
        let gatedByTheModelControl = actions.contains("if blockEnabled(layout) {\n            actions.append(DayGridMenuAction(id: \"block\", title: BlockCopy.title) { openBlock() })") && screen.contains("private func blockEnabled(_ layout: DayModelLayout) -> Bool { layout.blockControl == .enabled }")
        let neverTheAvailableControl = !actions.contains("createEnabled(layout), let") && !open.contains("controls.create")
        let slotsOnlyWhenACreateOrBlockControlIsOn = candidates.contains("(createEnabled(layout) || blockEnabled(layout)) ? DayGridMetrics(layout: layout.layout).emptySlots(entries: layout.layout.entries, now: Business.now(), timeZoneId: model.providerTimezone ?? Business.timeZone.identifier) : []")
        let weekSlotsFollowTheSameRule = week.contains("let canCreate = coachScope.editable && (column.day.controls.create == .enabled || column.day.blockControl == .enabled)")
        let opensFromTheSelectedSlotWithTheModelForm = open.contains("blockEnabled(layout)") && open.contains("selection.menuAction(current: scope)") && open.contains("CalendarForm.block(date: day, startingAt: target.start, layout: layout, targeting: fresh)") && open.contains("sheetMode = .block") && open.contains("presentedTarget = target")
        let noLegacyTimeOff = !screen.contains("timeOff") && !screen.contains("TimeOff") && !screen.contains("hours.set")
        let blocksOnlyThroughTheOneWrite = screen.components(separatedBy: "blockTime").count - 1 == 1 && screen.contains("case .block(let input): result = await attempt")
        #expect(!actions.isEmpty && !open.isEmpty && !candidates.isEmpty && !week.isEmpty)
        #expect(gatedByTheModelControl)
        #expect(neverTheAvailableControl)
        #expect(slotsOnlyWhenACreateOrBlockControlIsOn)
        #expect(weekSlotsFollowTheSameRule)
        #expect(opensFromTheSelectedSlotWithTheModelForm)
        #expect(noLegacyTimeOff)
        #expect(blocksOnlyThroughTheOneWrite)
    }

    @Test(.enabled(if: CalendarMountedWiringTests.appSources != nil)) func theBlockSheetUsesTheModelCopyAndFieldsShowsOnlyServerTextAndKeepsTheNotePrivate() {
        let sheet = Self.source("CalendarAvailabilitySheet.swift")
        let screen = Self.source("CalendarDayGrid.swift")
        let block = Self.section(of: sheet, from: "struct BlockFormView: View {", to: "struct AvailabilitySheet: View {")
        let submit = Self.section(of: screen, from: "private func submit() async {", to: "private var sheetBinding")
        let modelCopy = block.contains("BlockCopy.subtitle(date: form.date)") && block.contains("BlockCopy.onceLabel") && block.contains("BlockCopy.weeklyLabel") && block.contains("BlockCopy.justThisDay") && block.contains("BlockCopy.repeatSummary(date: form.date, until: form.until)") && block.contains("BlockCopy.untilLabel") && block.contains("BlockCopy.clearDate") && block.contains("BlockCopy.notePlaceholder") && block.contains("BlockCopy.action")
        let serverTextOnly = block.contains("form.errors[.start]?.message") && block.contains("form.errors[.end]?.message") && block.contains("form.errors[.recurrence]?.message") && block.contains("form.errors[.until]?.message") && block.contains("if let message = form.formError {")
        let untilFromTheModel = block.contains("if form.repeatChoice == .everyWeek {") && block.contains("form.setUntil(form.firstEligibleUntil)") && block.contains("form.setUntil(nil)") && block.contains("lowerBound: untilRange.lowerBound")
        let saveFromTheModel = block.contains(".disabled(form.saveBlock(layout: layout) != nil)")
        let noteOnlyInALocalFieldAndTheModelSetter = block.contains("@State private var noteText = \"\"") && block.contains("TextField(BlockCopy.notePlaceholder, text: $noteText, prompt: Text(BlockCopy.notePlaceholder).foregroundStyle(SagePaint.secondaryText), axis: .vertical)") && block.contains("form.setNote(capped)")
        let noteLines = block.components(separatedBy: "\n").filter { $0.contains("noteText") }
        let noteNeverInALabelOrAnnouncement = noteLines.filter { $0.contains("accessibility") || $0.contains("toasts") || $0.contains("Text(noteText") || $0.contains("\\(noteText") || $0.contains("print") }.isEmpty
        let formNeverReadsTheNote = !sheet.contains("form.note") && !screen.contains("form.note") && !screen.contains("form?.note") && !sheet.contains(".note.text")
        let successOnlyFromTheModelAfterApplied = submit.contains("if let line = form?.successLine { toasts.success(line) }") && !screen.contains("Blocked. My page skips it.") && !sheet.contains("Blocked. My page skips it.")
        #expect(!block.isEmpty)
        #expect(modelCopy)
        #expect(serverTextOnly)
        #expect(untilFromTheModel)
        #expect(saveFromTheModel)
        #expect(noteOnlyInALocalFieldAndTheModelSetter)
        #expect(!noteLines.isEmpty)
        #expect(noteNeverInALabelOrAnnouncement)
        #expect(formNeverReadsTheNote)
        #expect(successOnlyFromTheModelAfterApplied)
    }
}
