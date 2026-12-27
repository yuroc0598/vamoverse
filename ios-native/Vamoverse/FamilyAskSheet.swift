import SwiftUI
import VamoKit

struct FamilyAskSheet: View {
    let bookingId: String
    let token: String?
    let targets: MoveTargetsResponse?
    let loading: Bool
    let coachFirst: String
    let sessionKind: String
    let currentStartsAt: Date
    let currentEndsAt: Date
    let currentPlace: String?
    let timeZone: String
    let chargeCents: Int?
    let supersedes: String?
    let supersedesAskedFor: String?
    let onDone: () -> Void
    let onBack: () -> Void
    let onMessage: () -> Void
    @Environment(SessionStore.self) private var session
    @Environment(Toasts.self) private var toasts
    @State private var live: MoveTargetsResponse?
    @State private var timeRef: String?
    @State private var pickedFallback: MoveTimeOption?
    @State private var placeOnly = false
    @State private var courtId: String?
    @State private var reasonKey: String?
    @State private var note = ""
    @State private var ifDeclined = "keep"
    @State private var missing = false
    @State private var notice: String?
    @State private var sending = false

    private var hitting: Bool { sessionKind == "hitting" }
    private var noun: String { hitting ? "session" : "lesson" }
    private var current: MoveTargetsResponse? { live ?? targets }
    private var times: [MoveTimeOption] {
        var seen = Set<String>()
        return (current?.times ?? []).filter { option in
            let key = option.ref ?? "\(option.dayText)|\(option.timeText)|\(option.place ?? "")"
            if seen.contains(key) { return false }
            seen.insert(key)
            return true
        }
    }
    private var days: [String] {
        var order: [String] = []
        for option in times where !order.contains(option.dayText) { order.append(option.dayText) }
        return order
    }
    private var picked: MoveTimeOption? {
        if let timeRef { return times.first { $0.ref == timeRef } }
        return pickedFallback
    }
    private var currentCourt: String? {
        current?.places.first { $0.name == currentPlace }?.courtId
    }
    private var placeChanged: Bool { courtId != nil && courtId != currentCourt }
    private var differs: Bool { picked?.ref != nil || placeChanged }
    private var asking: Bool { timeRef != nil || pickedFallback != nil || placeOnly }
    private var placeIsOnly: Bool { placeOnly && picked == nil }

    var body: some View {
        Group {
            if !asking {
                stepOne
            } else {
                stepTwo
            }
        }
        .onChange(of: targets) { _, fresh in
            if live == nil, let fresh {
                courtId = fresh.places.first { $0.name == currentPlace }?.courtId
            }
        }
        .toastLayer(toasts)
    }

    private var stepOne: some View {
        List {
            Section {
                if loading && current == nil {
                    ProgressView()
                        .frame(maxWidth: .infinity)
                        .accessibilityIdentifier("booking.rescheduleLoading")
                } else if let current {
                    if current.allowed {
                        Text(FamilyAskCopy.rescheduleLead(coach: coachFirst))
                            .font(.subheadline)
                            .foregroundStyle(SagePaint.secondaryText)
                            .accessibilityIdentifier("booking.rescheduleSubtitle")
                    } else {
                        Text(current.reason ?? "")
                            .font(.subheadline)
                            .foregroundStyle(SagePaint.secondaryText)
                            .accessibilityIdentifier("booking.rescheduleSubtitle")
                    }
                }
            }
            if let current, current.allowed {
                ForEach(days, id: \.self) { day in
                    Section(header: SageHeader(day)) {
                        ForEach(timesFor(day: day), id: \.self) { option in
                            Button {
                                timeRef = option.ref
                                pickedFallback = option.ref == nil ? option : nil
                                placeOnly = false
                            } label: {
                                Text("\(option.dayText) · \(option.timeText)")
                                    .font(.subheadline.weight(.medium))
                                    .frame(maxWidth: .infinity, alignment: .leading)
                                    .padding(.vertical, 8)
                                    .contentShape(Rectangle())
                            }
                            .buttonStyle(.plain)
                            .accessibilityIdentifier("booking.rescheduleOption")
                        }
                    }
                }
                Section {
                    Button(FamilyAskCopy.sameTimePlace) {
                        placeOnly = true
                        timeRef = nil
                        pickedFallback = nil
                    }
                    .buttonStyle(.bordered)
                    .accessibilityIdentifier("booking.reschedulePlaceOnly")
                }
            }
            if let current, !current.allowed || current.times.isEmpty {
                Section {
                    Button("Message \(coachFirst)") { onMessage() }
                        .buttonStyle(.bordered)
                        .accessibilityIdentifier("booking.rescheduleMessage")
                }
            }
        }
    }

    private func timesFor(day: String) -> [MoveTimeOption] {
        times.filter { $0.dayText == day }
    }

    private var stepTwo: some View {
        List {
            Section {
                Text(FamilyAskCopy.askSheetTitle(coach: coachFirst, placeOnly: placeIsOnly, hitting: hitting))
                    .font(.headline)
                    .accessibilityIdentifier("booking.askTitle")
                if supersedes != nil, let askedFor = supersedesAskedFor {
                    Text(FamilyAskCopy.changeBanner(askedFor: askedFor))
                        .font(.subheadline)
                        .foregroundStyle(SagePaint.secondaryText)
                        .accessibilityIdentifier("booking.askSupersedes")
                }
                VStack(alignment: .leading, spacing: 8) {
                    Text("\(coachFirst) has to accept first")
                        .font(.subheadline.weight(.medium))
                    askRow(label: "Current time", value: FamilyAskCopy.spanText(start: currentStartsAt, end: currentEndsAt, timeZone: timeZone))
                    askRow(label: "New time", value: picked.map { "\($0.dayText) · \($0.timeText)" } ?? "Same time")
                    if let currentPlace {
                        askRow(label: "Current place", value: currentPlace)
                    }
                    Text(termsLine)
                        .font(.subheadline)
                    Text(FamilyAskCopy.askCurrentCounts(placeOnly: placeIsOnly))
                        .font(.subheadline)
                        .foregroundStyle(SagePaint.secondaryText)
                }
                .padding(12)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(SagePaint.infoFill, in: RoundedRectangle(cornerRadius: 12))
                .accessibilityIdentifier("booking.askBox")
            }
            Section(header: SageHeader("Place")) {
                ForEach(sortedPlaces, id: \.courtId) { place in
                    Button {
                        courtId = place.courtId
                    } label: {
                        HStack {
                            Text(place.name)
                                .font(.subheadline)
                                .foregroundStyle(Color.primary)
                            Spacer(minLength: 8)
                            if courtId == place.courtId {
                                Image(systemName: "checkmark")
                                    .foregroundStyle(SagePaint.positive)
                                    .accessibilityHidden(true)
                            }
                        }
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .padding(.vertical, 8)
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .accessibilityIdentifier("booking.askPlace")
                }
            }
            Section {
                if let notice {
                    Text(notice)
                        .font(.subheadline)
                        .foregroundStyle(SagePaint.attention)
                        .accessibilityIdentifier("booking.askNotice")
                }
                MoveReasonField(reasons: MoveReasonList.ordered, selection: $reasonKey, note: $note, coachFirst: coachFirst, missingReason: missing)
                    .onChange(of: reasonKey) { _, fresh in if fresh != nil { missing = false } }
            }
            Section(header: SageHeader("If \(coachFirst) declines")) {
                ForEach(["keep", "cancel"], id: \.self) { value in
                    Button {
                        ifDeclined = value
                    } label: {
                        HStack {
                            Text(value == "keep" ? "Keep the \(noun) as it is" : "Cancel the \(noun), at no charge")
                                .font(.subheadline)
                                .foregroundStyle(Color.primary)
                            Spacer(minLength: 8)
                            if ifDeclined == value {
                                Image(systemName: "checkmark")
                                    .foregroundStyle(SagePaint.positive)
                                    .accessibilityHidden(true)
                            }
                        }
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .padding(.vertical, 8)
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .accessibilityIdentifier("booking.askIfDeclined")
                }
            }
            Section {
                Button(supersedes != nil ? FamilyAskCopy.sendNewRequest : "Ask \(coachFirst)") { Task { await submit() } }
                    .buttonStyle(EPProminent())
                    .disabled(!differs || sending)
                    .accessibilityIdentifier("booking.askSend")
                Button(FamilyAskCopy.back) {
                    timeRef = nil
                    pickedFallback = nil
                    placeOnly = false
                }
                .buttonStyle(.bordered)
                .disabled(sending)
                .accessibilityIdentifier("booking.askBack")
            }
        }
    }

    private func askRow(label: String, value: String) -> some View {
        HStack(alignment: .firstTextBaseline) {
            Text(label)
                .font(.subheadline)
                .foregroundStyle(SagePaint.secondaryText)
            Spacer(minLength: 12)
            Text(value)
                .font(.subheadline)
                .multilineTextAlignment(.trailing)
        }
    }

    private var sortedPlaces: [MoveTargetsPlace] {
        let places = current?.places ?? []
        return places.filter { $0.courtId == currentCourt } + places.filter { $0.courtId != currentCourt }
    }

    private var termsLine: String {
        if let picked {
            let charge = (picked.chargeAt != nil || picked.chargedAtOnce) ? chargeCents : nil
            return FamilyAskCopy.askTermsLine(coach: coachFirst, freeCancelUntil: picked.freeCancelUntil, timeZone: timeZone, chargeCents: charge, chargedAtOnce: picked.chargedAtOnce)
        }
        let charge = current?.current?.chargeAt != nil ? chargeCents : nil
        return FamilyAskCopy.askTermsLine(coach: coachFirst, freeCancelUntil: current?.current?.freeCancelUntil, timeZone: timeZone, chargeCents: charge, chargedAtOnce: false)
    }

    private func submit() async {
        guard differs, !sending else { return }
        guard let version = current?.version else { return }
        guard let reasonKey else {
            missing = true
            return
        }
        sending = true
        defer { sending = false }
        do throws(APIError) {
            let input = FamilyMoveAskInput(
                bookingId: bookingId, version: version,
                time: picked?.ref,
                place: placeChanged ? courtId.map { FamilyMoveAskPlace(courtId: $0) } : nil,
                reasonKey: reasonKey, note: note.isEmpty ? nil : note, ifDeclined: ifDeclined, supersedes: supersedes)
            _ = try await session.api.run(.createBookingMoveRequest, input, idempotencyKey: UUID().uuidString.lowercased()) as MoveCard
            toasts.success(FamilyAskCopy.askSentLine(coach: coachFirst))
            onDone()
        } catch {
            if error.code == "conflict" {
                if let fresh: MoveTargetsResponse = try? await session.api.run(.listBookingMoveTargets, BookingInput(bookingId: bookingId, token: token)) {
                    live = fresh
                    if let timeRef, !fresh.times.contains(where: { $0.ref == timeRef }) { self.timeRef = nil }
                    if let courtId, !fresh.places.contains(where: { $0.courtId == courtId }) {
                        self.courtId = fresh.places.first { $0.name == currentPlace }?.courtId
                    }
                    notice = FamilyAskCopy.changedNotice
                } else {
                    toasts.error(error)
                }
            } else if error.code == "unprocessable" {
                missing = true
            } else {
                session.handle(error)
                toasts.error(error)
            }
        }
    }
}

struct OwnMoveWaitingBox: View {
    let card: MoveCard
    let coachFirst: String
    let onChange: () -> Void
    let reload: @MainActor () async -> Void
    @Environment(SessionStore.self) private var session
    @Environment(Toasts.self) private var toasts
    @State private var sending = false

    private var first: MoveDate? { card.dates.first }
    private var noun: String { FamilyAskCopy.noun(first) }
    private var oldAt: String {
        guard let first else { return "" }
        return FamilyAskCopy.atText(first.old.startsAt, timeZone: first.timezone)
    }
    private var oldSpan: String {
        guard let first else { return "" }
        return FamilyAskCopy.spanText(start: first.old.startsAt, end: first.old.endsAt, timeZone: first.timezone)
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(FamilyAskCopy.ownWaitingHeading(coach: coachFirst))
                .font(.headline)
                .accessibilityIdentifier("booking.ownWaitingHeading")
            ForEach(card.dates) { date in
                changeRows(date: date)
            }
            if let reason = card.reason {
                HStack(spacing: 8) {
                    Text("Reason")
                        .font(.subheadline)
                        .foregroundStyle(SagePaint.secondaryText)
                    Image(systemName: MoveReasonIcon.symbol(key: reason.key))
                        .foregroundStyle(SagePaint.secondaryText)
                        .accessibilityHidden(true)
                    Text(reason.label)
                        .font(.subheadline.weight(.medium))
                }
                .accessibilityIdentifier("booking.ownWaitingReason")
                if let note = card.note, !note.isEmpty {
                    Text(note)
                        .font(.subheadline)
                        .foregroundStyle(SagePaint.secondaryText)
                }
            }
            Text(FamilyAskCopy.ownDeclineLine(coach: coachFirst, noun: noun, oldAt: oldSpan, ifDeclined: card.ifDeclined))
                .font(.subheadline)
                .foregroundStyle(SagePaint.secondaryText)
            Text(FamilyAskCopy.deadlineLine(card: card))
                .font(.subheadline)
                .foregroundStyle(SagePaint.secondaryText)
            HStack(spacing: 12) {
                Button(FamilyAskCopy.changeRequest) { onChange() }
                    .buttonStyle(.bordered)
                    .disabled(sending)
                    .accessibilityIdentifier("booking.ownWaitingChange")
                Button(FamilyAskCopy.keepLabel(card: card)) { Task { await keep() } }
                    .buttonStyle(.bordered)
                    .disabled(sending)
                    .accessibilityIdentifier("booking.ownWaitingKeep")
            }
        }
        .padding(12)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Color.white, in: RoundedRectangle(cornerRadius: 12))
        .accessibilityIdentifier("booking.ownWaiting")
    }

    private func changeRows(date: MoveDate) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            if date.changesTime {
                changeRow(label: "Current time", value: FamilyAskCopy.spanText(start: date.old.startsAt, end: date.old.endsAt, timeZone: date.timezone), struck: true, mark: false)
                changeRow(label: "New time", value: FamilyAskCopy.spanText(start: date.new.startsAt, end: date.new.endsAt, timeZone: date.timezone), struck: false, mark: true)
            }
            if date.changesPlace {
                changeRow(label: "Current place", value: date.old.place ?? "", struck: true, mark: false)
                changeRow(label: "New place", value: date.new.place ?? "", struck: false, mark: true)
            }
        }
    }

    private func changeRow(label: String, value: String, struck: Bool, mark: Bool) -> some View {
        HStack(alignment: .firstTextBaseline) {
            Text(label)
                .font(.subheadline)
                .foregroundStyle(SagePaint.secondaryText)
            Spacer(minLength: 12)
            Text(value)
                .font(.subheadline.weight(mark ? .medium : .regular))
                .strikethrough(struck)
                .padding(.horizontal, mark ? 4 : 0)
                .background(mark ? Color.yellow.opacity(0.3) : Color.clear, in: RoundedRectangle(cornerRadius: 4))
                .multilineTextAlignment(.trailing)
        }
    }

    private func keep() async {
        guard !sending else { return }
        sending = true
        defer { sending = false }
        do throws(APIError) {
            _ = try await session.api.run(.retractMoveRequest, FamilyMoveRetractInput(changeId: card.changeId, version: card.version), idempotencyKey: UUID().uuidString.lowercased()) as MoveCard
            toasts.success(FamilyAskCopy.keptOwnLine(oldAt: oldAt, coach: coachFirst))
            await reload()
        } catch {
            if error.code == "conflict" {
                toasts.error(error)
                await reload()
            } else {
                session.handle(error)
                toasts.error(error)
            }
        }
    }
}
