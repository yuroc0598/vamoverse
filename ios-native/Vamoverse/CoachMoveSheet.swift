import SwiftUI
import VamoKit

public struct CoachMoveEntry: View {
    let sessionId: String?
    let dayId: String?
    let eventId: String?
    let sessionKind: String
    let sessionTitle: String
    let timeZone: String
    let startsAt: Date
    let endsAt: Date
    let place: String?
    let repeats: Bool
    let lastDate: Bool
    let moveRequest: MoveCard?
    let token: String?
    let reload: @MainActor () async -> Void
    let onDone: (String) -> Void
    @State private var showSheet = false
    @State private var changeCard: MoveCard?

    public init(sessionId: String? = nil, dayId: String? = nil, eventId: String? = nil, sessionKind: String, sessionTitle: String, timeZone: String, startsAt: Date, endsAt: Date, place: String? = nil, repeats: Bool = false, lastDate: Bool = false, moveRequest: MoveCard? = nil, token: String? = nil, reload: @escaping @MainActor () async -> Void, onDone: @escaping (String) -> Void) {
        self.sessionId = sessionId; self.dayId = dayId; self.eventId = eventId; self.sessionKind = sessionKind
        self.sessionTitle = sessionTitle; self.timeZone = timeZone
        self.startsAt = startsAt; self.endsAt = endsAt; self.place = place
        self.repeats = repeats; self.lastDate = lastDate; self.moveRequest = moveRequest; self.token = token
        self.reload = reload; self.onDone = onDone
    }

    public var body: some View {
        Group {
            if let card = moveRequest, card.isOpen {
                CoachMovePanel(card: card, sessionKind: sessionKind, timeZone: timeZone, token: token, reload: reload, onDone: onDone, onChangeRequest: {
                    changeCard = card
                    showSheet = true
                })
            } else if sessionKind != "tournament" && (sessionKind != "camp" || (eventId != nil && dayId != nil)) {
                Button(MoveCoachCopy.title) { showSheet = true }
                    .buttonStyle(.bordered)
                    .accessibilityIdentifier("coachMove.open")
            }
        }
        .sheet(isPresented: $showSheet) {
            CoachMoveSheet(sessionId: sessionId, dayId: dayId, eventId: eventId, sessionKind: sessionKind, sessionTitle: sessionTitle, timeZone: timeZone, startsAt: startsAt, endsAt: endsAt, place: place, repeats: repeats, lastDate: lastDate, supersedes: changeCard?.changeId, initialDate: changeCard?.dates.first, token: token, reload: reload, onDone: { toast in
                showSheet = false
                changeCard = nil
                onDone(toast)
            }, onBack: {
                showSheet = false
                changeCard = nil
            })
        }
    }
}

public struct CoachMoveSheet: View {
    let sessionId: String?
    let dayId: String?
    let eventId: String?
    let sessionKind: String
    let sessionTitle: String
    let timeZone: String
    let startsAt: Date
    let endsAt: Date
    let place: String?
    let repeats: Bool
    let lastDate: Bool
    let supersedes: String?
    let token: String?
    let reload: @MainActor () async -> Void
    let onDone: (String) -> Void
    let onBack: () -> Void
    @Environment(SessionStore.self) private var session
    @Environment(Toasts.self) private var toasts
    @Environment(\.dismiss) private var dismiss
    @State private var scope = "one"
    @State private var newStart: Date
    @State private var newDuration: Int
    @State private var newPlace: String
    @State private var courtId: String
    @State private var courts: [CourtOption] = []
    @State private var preview: CoachMovePreview?
    @State private var previewError: String?
    @State private var reasonKey: String?
    @State private var note: String
    @State private var missingReason = false
    @State private var ifDeclined: String
    @State private var clashFor: Bool?
    @State private var changedMessage: String?
    @State private var busy = false

    public init(sessionId: String? = nil, dayId: String? = nil, eventId: String? = nil, sessionKind: String, sessionTitle: String, timeZone: String, startsAt: Date, endsAt: Date, place: String? = nil, repeats: Bool = false, lastDate: Bool = false, supersedes: String? = nil, initialDate: MoveDate? = nil, initialDay: String? = nil, initialStartTime: String? = nil, initialDurationMinutes: Int? = nil, initialCourtId: String? = nil, initialPlace: String? = nil, initialReasonKey: String? = nil, initialNote: String? = nil, initialIfDeclined: String? = nil, token: String? = nil, reload: @escaping @MainActor () async -> Void, onDone: @escaping (String) -> Void, onBack: @escaping () -> Void) {
        self.sessionId = sessionId; self.dayId = dayId; self.eventId = eventId; self.sessionKind = sessionKind
        self.sessionTitle = sessionTitle; self.timeZone = timeZone
        self.startsAt = startsAt; self.endsAt = endsAt; self.place = place
        self.repeats = repeats; self.lastDate = lastDate; self.supersedes = supersedes; self.token = token
        self.reload = reload; self.onDone = onDone; self.onBack = onBack
        let zone = TimeZone(identifier: timeZone) ?? .current
        var start = initialDate?.new.startsAt ?? startsAt
        if let day = initialDay, let time = initialStartTime {
            let formatter = DateFormatter()
            formatter.dateFormat = "yyyy-MM-dd HH:mm"
            formatter.timeZone = zone
            if let parsed = formatter.date(from: "\(day) \(time)") { start = parsed }
        }
        _newStart = State(initialValue: start)
        _newDuration = State(initialValue: initialDurationMinutes ?? max(15, Int(endsAt.timeIntervalSince(startsAt) / 60)))
        _newPlace = State(initialValue: initialPlace ?? initialDate?.new.place ?? place ?? "")
        _courtId = State(initialValue: initialCourtId ?? "")
        _reasonKey = State(initialValue: initialReasonKey)
        _note = State(initialValue: initialNote ?? "")
        _ifDeclined = State(initialValue: initialIfDeclined ?? "keep")
    }

    private var durationMinutes: Int { max(15, Int(endsAt.timeIntervalSince(startsAt) / 60)) }
    private var noun: String { MoveCoachCopy.coachNoun(sessionKind: sessionKind) }
    private var camp: Bool { sessionKind == "camp" }
    private var dayMode: Bool { eventId != nil && dayId != nil }
    private var showScope: Bool { repeats && !lastDate && !dayMode }

    private var zone: TimeZone { TimeZone(identifier: timeZone) ?? .current }

    private var zonedCalendar: Calendar {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = zone
        return calendar
    }

    private func parts(_ date: Date) -> (day: String, time: String) {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: timeZone) ?? .current
        let c = calendar.dateComponents([.year, .month, .day, .hour, .minute], from: date)
        return (String(format: "%04d-%02d-%02d", c.year ?? 0, c.month ?? 0, c.day ?? 0),
                String(format: "%02d:%02d", c.hour ?? 0, c.minute ?? 0))
    }

    private var changed: Bool {
        let want = parts(newStart)
        let have = parts(startsAt)
        return want.day != have.day || want.time != have.time || newDuration != durationMinutes || newPlace.trimmingCharacters(in: .whitespaces) != (place ?? "")
    }

    private var wish: MoveWish {
        let want = parts(newStart)
        let have = parts(startsAt)
        let trimmed = newPlace.trimmingCharacters(in: .whitespaces)
        let place: MoveWishPlace?
        if !courtId.isEmpty {
            place = MoveWishPlace(courtId: courtId)
        } else if !trimmed.isEmpty, trimmed != (self.place ?? "") {
            place = MoveWishPlace(text: trimmed)
        } else {
            place = nil
        }
        return MoveWish(sessionId: sessionId, dayId: dayId, scope: scope,
                        date: want.day != have.day ? want.day : nil,
                        startTime: want.time != have.time ? want.time : nil,
                        durationMinutes: newDuration, place: place)
    }

    private var dayWish: DayMoveWish {
        let want = parts(newStart)
        let have = parts(startsAt)
        let trimmed = newPlace.trimmingCharacters(in: .whitespaces)
        let place: MoveWishPlace?
        if !courtId.isEmpty {
            place = MoveWishPlace(courtId: courtId)
        } else if !trimmed.isEmpty, trimmed != (self.place ?? "") {
            place = MoveWishPlace(text: trimmed)
        } else {
            place = nil
        }
        let end = newStart.addingTimeInterval(TimeInterval(newDuration * 60))
        let timeChanged = want.day != have.day || want.time != have.time
        return DayMoveWish(date: want.day != have.day ? want.day : nil,
                           startTime: timeChanged ? want.time : nil,
                           endTime: timeChanged ? parts(end).time : nil,
                           place: place)
    }

    private var signature: String {
        "\(scope)|\(parts(newStart).day)|\(parts(newStart).time)|\(newDuration)|\(courtId)|\(newPlace)|\(sessionId ?? "")|\(dayId ?? "")"
    }

    private var passedPick: Bool { newStart < Business.now() }
    private var midnightPick: Bool {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: timeZone) ?? .current
        let end = newStart.addingTimeInterval(TimeInterval(newDuration * 60))
        return !calendar.isDate(newStart, inSameDayAs: end)
    }

    private var hasAnyone: Bool {
        guard let preview else { return false }
        return preview.hasBooked || preview.onlyInvited
    }

    public var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 12) {
                    if showScope {
                        Picker("Scope", selection: $scope) {
                            Text("Just \(VamoFormat.monthDay(startsAt, timeZone: timeZone))").tag("one")
                            Text(MoveCoachCopy.allFromThenOn).tag("from_then_on")
                        }
                        .pickerStyle(.segmented)
                        .accessibilityIdentifier("coachMove.scope")
                    }
                    Text(MoveCoachCopy.newDay).font(.headline)
                    DatePicker("", selection: $newStart, displayedComponents: .date)
                        .datePickerStyle(.compact)
                        .environment(\.timeZone, zone)
                        .environment(\.calendar, zonedCalendar)
                        .accessibilityIdentifier("coachMove.day")
                    Text(MoveCoachCopy.newTime).font(.headline)
                    DatePicker("", selection: $newStart, displayedComponents: .hourAndMinute)
                        .datePickerStyle(.compact)
                        .environment(\.timeZone, zone)
                        .environment(\.calendar, zonedCalendar)
                        .accessibilityIdentifier("coachMove.time")
                    if passedPick {
                        Text(PickTimeLogic.passedLine)
                            .font(.subheadline)
                            .accessibilityIdentifier("coachMove.passed")
                    } else if midnightPick {
                        Text(PickTimeLogic.midnightLine)
                            .font(.subheadline)
                            .accessibilityIdentifier("coachMove.midnight")
                    }
                    Text(MoveCoachCopy.whereLabel).font(.headline)
                    CourtPicker(courtId: $courtId, place: $newPlace, courts: courts, scope: "coachMove")
                    if !changed {
                        currentNewBox
                    }
                    if let message = changedMessage {
                        Text(message)
                            .font(.subheadline)
                            .accessibilityIdentifier("coachMove.changed")
                    }
                    if let preview {
                        if let refusal = preview.refusal {
                            Text(MoveCoachCopy.refusalLine(reason: refusal.reason, title: refusal.title, start: refusal.startsAt, end: refusal.endsAt, timeZone: timeZone, message: preview.message))
                                .font(.subheadline)
                                .accessibilityIdentifier("coachMove.refusal")
                        } else if hasAnyone {
                            previewCard(preview)
                        }
                    } else if let error = previewError {
                        Text(error)
                            .font(.subheadline)
                            .accessibilityIdentifier("coachMove.previewError")
                    }
                    if let preview, preview.refusal == nil, clashFor == nil {
                        if preview.reasonNeeded, hasAnyone {
                            MoveReasonField(reasons: MoveReasonList.ordered, selection: $reasonKey, note: $note, coachFirst: "", missingReason: missingReason, showsSees: false)
                        }
                        if !preview.isClass, hasAnyone, preview.booked.families > 0 || preview.booked.players > 0 {
                            Text(MoveCoachCopy.ifDeclines(name: MoveCopy.firstName(preview.booked.names.first ?? "")))
                                .font(.subheadline)
                            Picker("If declines", selection: $ifDeclined) {
                                Text(MoveCoachCopy.keepAsIs(noun: noun)).tag("keep")
                                Text(MoveCoachCopy.cancelAtNoCharge(noun: noun)).tag("cancel")
                            }
                            .pickerStyle(.segmented)
                            .accessibilityIdentifier("coachMove.ifDeclined")
                        }
                        if supersedes != nil {
                            Text(MoveCoachCopy.replacesWaiting)
                                .font(.subheadline)
                                .foregroundStyle(SagePaint.secondaryText)
                                .accessibilityIdentifier("coachMove.replaces")
                        }
                        buttons(preview)
                    }
                    if let preview, preview.refusal == nil, clashFor != nil {
                        clashSheet(preview, moveNow: clashFor ?? false)
                    }
                }
                .padding(16)
            }
            .navigationTitle(MoveCoachCopy.title)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button(MoveCoachCopy.close) { onBack(); dismiss() }
                }
            }
            .task(id: signature) { await loadPreview(clearChanged: true) }
            .task {
                if let list: [Court] = try? await session.api.run(.listCourts, NoInput()) {
                    courts = list.map(CourtOption.init)
                }
            }
        }
        .toastLayer(toasts)
    }

    private var currentNewBox: some View {
        Card {
            HStack {
                Text(MoveCopy.currentTime)
                    .font(.subheadline)
                    .foregroundStyle(SagePaint.secondaryText)
                Spacer()
                Text(MoveWhen.dayRange(start: startsAt, end: endsAt, timeZone: timeZone))
                    .font(.subheadline)
            }
            .accessibilityIdentifier("coachMove.current")
            HStack {
                Text(MoveCopy.newTime)
                    .font(.subheadline)
                    .foregroundStyle(SagePaint.secondaryText)
                Spacer()
                Text(MoveCoachCopy.pickNew)
                    .font(.subheadline)
                    .foregroundStyle(SagePaint.secondaryText)
            }
            .accessibilityIdentifier("coachMove.new")
        }
    }

    private func previewCard(_ preview: CoachMovePreview) -> some View {
        let placeOnly = preview.dates.count == 1 && preview.dates.allSatisfy { CoachMoveSheetPreview.changes($0) == ["place"] }
        return Card {
            if let heading = MoveCoachCopy.cardHeading(preview: preview), !heading.isEmpty {
                Text(heading)
                    .font(.headline)
                    .accessibilityIdentifier("coachMove.cardHeading")
            }
            if preview.dates.count > 1 {
                Text(MoveCoachCopy.sameChange(days: preview.dates.map { VamoFormat.monthDay($0.old.startsAt, timeZone: timeZone) }))
                    .font(.subheadline)
                    .foregroundStyle(SagePaint.secondaryText)
                    .accessibilityIdentifier("coachMove.sameChange")
            }
            if let date = preview.dates.first {
                CoachMoveChangeRows(changes: CoachMoveSheetPreview.changes(date), old: date.old, new: date.new, timeZone: timeZone)
            }
            if preview.isClass, !preview.booked.names.isEmpty {
                DisclosureGroup(MoveCoachCopy.whosBooked) {
                    ForEach(preview.booked.names, id: \.self) { name in
                        Text(name).font(.subheadline)
                    }
                }
                .font(.subheadline)
                .accessibilityIdentifier("coachMove.whosBooked")
            }
            if preview.reasonNeeded, let sees = MoveCoachCopy.seesLine(preview: preview, camp: camp) {
                Text(sees)
                    .font(.subheadline)
                    .foregroundStyle(SagePaint.secondaryText)
                    .accessibilityIdentifier("coachMove.sees")
            }
            if !preview.isClass, !preview.onlyInvited {
                Text(placeOnly ? "Until then the current place counts." : MoveCoachCopy.askFirstNoteOne)
                    .font(.subheadline)
                    .foregroundStyle(SagePaint.secondaryText)
                    .accessibilityIdentifier("coachMove.untilThen")
            }
        }
    }

    private func buttons(_ preview: CoachMovePreview) -> some View {
        let booked = preview.booked.families > 0 || preview.booked.players > 0
        let showMove = preview.isClass && !preview.onlyInvited && booked
        let showAsk = !preview.onlyInvited && (booked || !preview.isClass)
        let showInvite = preview.onlyInvited
        let showPlainMove = !preview.reasonNeeded && preview.booked.families == 0 && preview.booked.players == 0
        let placeOnly = preview.dates.count == 1 && preview.dates.allSatisfy { CoachMoveSheetPreview.changes($0) == ["place"] }
        let off = !changed || busy || passedPick || midnightPick
        return Group {
            if showMove {
                MoveBoxButton(title: busy ? "Sending…" : MoveCoachCopy.moveNow, style: .green, disabled: off) { Task { await ask(preview: preview, moveNow: true) } }
                    .accessibilityIdentifier("coachMove.moveNow")
                Text(MoveCoachCopy.moveNowNote(placeOnly: placeOnly))
                    .font(.subheadline)
                    .foregroundStyle(SagePaint.secondaryText)
            }
            if showAsk, preview.isClass {
                Text(MoveCoachCopy.askFirstNote(camp: camp, several: preview.dates.count > 1))
                    .font(.subheadline)
                    .foregroundStyle(SagePaint.secondaryText)
            }
            if showAsk, let askTitle = MoveCoachCopy.askButton(preview: preview) {
                MoveBoxButton(title: busy ? "Sending…" : askTitle, style: .green, disabled: off) { Task { await ask(preview: preview, moveNow: false) } }
                    .accessibilityIdentifier("coachMove.ask")
            }
            if showInvite {
                MoveBoxButton(title: busy ? "Sending…" : MoveCoachCopy.updateInvite, style: .green, disabled: off) { Task { await ask(preview: preview, moveNow: false) } }
                    .accessibilityIdentifier("coachMove.updateInvite")
            }
            if showPlainMove {
                MoveBoxButton(title: busy ? "Sending…" : MoveCoachCopy.move, style: .green, disabled: off) { Task { await ask(preview: preview, moveNow: false) } }
                    .accessibilityIdentifier("coachMove.move")
            }
            if missingReason {
                Text(MoveCoachCopy.chooseReason)
                    .font(.subheadline)
                    .accessibilityIdentifier("coachMove.chooseReason")
            }
        }
    }

    private func clashSheet(_ preview: CoachMovePreview, moveNow: Bool) -> some View {
        MoveQuestionBox(title: preview.clashes.count > 1 ? MoveCoachCopy.busyOn(dates: preview.clashes.count) : SessionMoveClash.title, titleId: "coachMove.overlapTitle") {
            ForEach(Array(preview.clashes.enumerated()), id: \.offset) { _, clash in
                Text(MoveCoachCopy.clashLine(title: clash.title, start: clash.startsAt, end: clash.endsAt, timeZone: timeZone))
                    .font(.subheadline)
                    .foregroundStyle(SagePaint.secondaryText)
            }
            Text(MoveCoachCopy.clashNote(asking: !moveNow))
                .font(.subheadline)
                .accessibilityIdentifier("coachMove.overlapNote")
            MoveBoxButton(title: moveNow ? MoveCoachCopy.moveAnyway : MoveCoachCopy.askAnyway, style: .red, disabled: busy) {
                Task { await sendConfirmed(preview: preview, moveNow: moveNow) }
            }
            .accessibilityIdentifier("coachMove.overlapGo")
            MoveBoxButton(title: MoveCoachCopy.back, style: .green, disabled: busy) { clashFor = nil }
                .accessibilityIdentifier("coachMove.overlapBack")
        }
    }

    private func loadPreview(clearChanged: Bool) async {
        previewError = nil
        if clearChanged { changedMessage = nil }
        if !changed || passedPick || midnightPick {
            preview = nil
            return
        }
        do throws(APIError) {
            if dayMode, let eventId, let dayId {
                preview = try await session.api.run(.dayMovePreview, DayMovePreviewInput(eventId: eventId, dayId: dayId, wish: dayWish))
            } else {
                preview = try await session.api.run(.previewCoachMove, CoachMovePreviewInput(wish: wish))
            }
        } catch {
            if Task.isCancelled { return }
            preview = nil
            previewError = error.message
        }
    }

    private func ask(preview: CoachMovePreview, moveNow: Bool) async {
        if preview.reasonNeeded, reasonKey == nil {
            missingReason = true
            return
        }
        if !preview.clashes.isEmpty, clashFor == nil {
            clashFor = moveNow
            return
        }
        await sendConfirmed(preview: preview, moveNow: moveNow)
    }

    private func sendConfirmed(preview: CoachMovePreview, moveNow: Bool) async {
        clashFor = nil
        busy = true
        defer { busy = false }
        do throws(APIError) {
            let result: CoachMoveResult
            if dayMode, let eventId, let dayId {
                let input = DayMoveSendInput(eventId: eventId, dayId: dayId, wish: dayWish, version: preview.version, reasonKey: reasonKey, note: note.isEmpty ? nil : note, allowOverlap: preview.clashes.isEmpty ? nil : true, supersedes: supersedes)
                if moveNow {
                    result = try await session.api.run(.dayMoveNow, input, idempotencyKey: UUID().uuidString.lowercased())
                } else {
                    result = try await session.api.run(.dayMoveAsk, input, idempotencyKey: UUID().uuidString.lowercased())
                }
            } else {
                let input = CoachMoveSendInput(wish: wish, version: preview.version, reasonKey: reasonKey, note: note.isEmpty ? nil : note, ifDeclined: !preview.isClass && !preview.onlyInvited && !moveNow ? ifDeclined : nil, allowOverlap: preview.clashes.isEmpty ? nil : true, supersedes: supersedes)
                if moveNow {
                    result = try await session.api.run(.coachMoveNow, input, idempotencyKey: UUID().uuidString.lowercased())
                } else {
                    result = try await session.api.run(.createCoachMoveRequest, input, idempotencyKey: UUID().uuidString.lowercased())
                }
            }
            session.dataChanged()
            await reload()
            onDone(sentToast(preview: preview, moveNow: moveNow, result: result))
        } catch {
            if MoveConflict.isConflict(error) {
                if error.reason == "clash" || error.reason == "same_class_overlap" || error.reason == "same_camp_overlap" || error.reason == "day_ask_open" {
                    await loadPreview(clearChanged: false)
                } else if error.reason == "session_started" {
                    changedMessage = "This \(noun) has started. Nothing moved."
                    await loadPreview(clearChanged: false)
                } else if error.reason == "camp_days_not_yet" {
                    changedMessage = error.message
                    await loadPreview(clearChanged: false)
                } else {
                    changedMessage = error.reason == "players_changed" || error.reason == "version_changed" ? MoveCoachCopy.playersChanged : error.message
                    await loadPreview(clearChanged: false)
                }
            } else if error.isInvalidInput {
                missingReason = true
            } else {
                session.handle(error)
                toasts.error(error)
            }
        }
    }

    private func sentToast(preview: CoachMovePreview, moveNow: Bool, result: CoachMoveResult) -> String {
        guard let card = result.card else {
            return preview.onlyInvited ? MoveCoachCopy.inviteUpdated : MoveCoachCopy.moved
        }
        if card.state == "applied" {
            return MoveCoachCopy.movedNowLine(preview: preview)
        }
        return MoveCoachCopy.sentLine(preview: preview, total: card.counts.total)
    }
}

enum CoachMoveSheetPreview {
    static func changes(_ date: CoachMovePreviewDate) -> [String] {
        var out: [String] = []
        if date.old.startsAt != date.new.startsAt || date.old.endsAt != date.new.endsAt { out.append("time") }
        if date.old.place != date.new.place { out.append("place") }
        return out
    }
}

struct CoachMoveChangeRows: View {
    let changes: [String]
    let old: MoveEndpoint
    let new: MoveEndpoint
    let timeZone: String

    var body: some View {
        VStack(spacing: 8) {
            if changes.contains("time") {
                HStack {
                    Text(MoveCopy.currentTime)
                        .font(.subheadline)
                        .foregroundStyle(SagePaint.secondaryText)
                    Spacer()
                    Text(MoveWhen.dayRange(start: old.startsAt, end: old.endsAt, timeZone: timeZone))
                        .font(.subheadline)
                        .strikethrough()
                }
                .accessibilityIdentifier("coachMove.currentTime")
                HStack {
                    Text(MoveCopy.newTime)
                        .font(.subheadline)
                        .foregroundStyle(SagePaint.secondaryText)
                    Spacer()
                    Text(MoveWhen.dayRange(start: new.startsAt, end: new.endsAt, timeZone: timeZone))
                        .font(.subheadline.weight(.medium))
                        .background(Color(hex: 0xFFF0CC))
                        .foregroundStyle(EP.ink)
                }
                .accessibilityIdentifier("coachMove.newTime")
            }
            if changes.contains("place") {
                HStack {
                    Text(MoveCopy.currentPlace)
                        .font(.subheadline)
                        .foregroundStyle(SagePaint.secondaryText)
                    Spacer()
                    Text(old.place ?? "")
                        .font(.subheadline)
                        .strikethrough()
                }
                .accessibilityIdentifier("coachMove.currentPlace")
                HStack {
                    Text(MoveCopy.newPlace)
                        .font(.subheadline)
                        .foregroundStyle(SagePaint.secondaryText)
                    Spacer()
                    Text(new.place ?? "")
                        .font(.subheadline.weight(.medium))
                        .background(Color(hex: 0xFFF0CC))
                        .foregroundStyle(EP.ink)
                }
                .accessibilityIdentifier("coachMove.newPlace")
            }
        }
    }
}

struct CoachMoveReasonLine: View {
    let reason: MoveReason?
    let note: String?

    var body: some View {
        if let reason {
            VStack(alignment: .leading, spacing: 4) {
                HStack(spacing: 8) {
                    Text(MoveCopy.reason)
                        .font(.subheadline)
                        .foregroundStyle(SagePaint.secondaryText)
                    Image(systemName: MoveReasonIcon.symbol(key: reason.key))
                        .foregroundStyle(SagePaint.secondaryText)
                        .accessibilityHidden(true)
                    Text(reason.label)
                        .font(.subheadline.weight(.medium))
                }
                .accessibilityIdentifier("coachMove.reason")
                if let note, !note.isEmpty {
                    Text(note)
                        .font(.subheadline)
                        .foregroundStyle(SagePaint.secondaryText)
                        .accessibilityIdentifier("coachMove.note")
                }
            }
        }
    }
}
