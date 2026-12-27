import SwiftUI
import VamoKit

struct MoveAnswersPage: View {
    let changeId: String
    let token: String?
    @Environment(SessionStore.self) private var session
    @Environment(Toasts.self) private var toasts

    init(changeId: String, token: String? = nil) {
        self.changeId = changeId
        self.token = token
    }

    var body: some View {
        Loaded(load: { () async throws(APIError) in
            try await session.api.run(.getMoveRequest, MoveRequestInput(changeId: changeId, token: token))
        }) { card, reload in
            ScrollView {
                MoveAnswersContent(card: card, token: token, reload: reload) { toast in
                    toasts.success(toast)
                }
                .padding(.horizontal, 16)
                .padding(.vertical, 12)
            }
            .navigationTitle("Move request")
            .navigationBarTitleDisplayMode(.inline)
        }
    }
}

struct MoveAnswersSheet: View {
    let card: MoveCard
    let token: String?
    let reload: @MainActor () async -> Void
    @Environment(Toasts.self) private var toasts
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        VStack(spacing: 0) {
            HStack(alignment: .firstTextBaseline) {
                if card.dates.count > 1 {
                    Text(MoveCopy.answerTitleMulti(what: MoveCopy.whatText(changesTime: card.dates[0].changesTime, changesPlace: card.dates[0].changesPlace)))
                        .font(.title3.bold())
                        .accessibilityIdentifier("moveAnswers.title")
                } else if let date = card.dates.first {
                    Text(MoveCopy.answerTitle(newStartsAt: date.new.startsAt, timeZone: date.timezone))
                        .font(.title3.bold())
                        .accessibilityIdentifier("moveAnswers.title")
                }
                Spacer(minLength: 12)
                Button(MoveCopy.close) { dismiss() }
                    .font(.subheadline.weight(.semibold))
                    .foregroundStyle(Color(hex: 0x4F7463))
                    .accessibilityIdentifier("moveAnswers.close")
            }
            .padding(.horizontal, 16)
            .padding(.vertical, 12)
            .background(EP.headerMint)
            ScrollView {
                MoveAnswersContent(card: card, token: token, reload: reload, header: false) { toast in
                    toasts.success(toast)
                    dismiss()
                }
                .padding(.horizontal, 16)
                .padding(.vertical, 12)
            }
        }
        .presentationDetents([.large])
    }
}

struct MoveAnswersContent: View {
    let card: MoveCard
    let token: String?
    let reload: @MainActor () async -> Void
    let onDone: (String) -> Void
    let header: Bool
    @Environment(SessionStore.self) private var session
    @Environment(Toasts.self) private var toasts
    @State private var live: MoveCard
    @State private var choices: [String: String] = [:]
    @State private var notice: String?
    @State private var noticeError = false
    @State private var busy = false
    @State private var declining: MovePlayer?

    init(card: MoveCard, token: String? = nil, reload: @escaping @MainActor () async -> Void, header: Bool = true, onDone: @escaping (String) -> Void) {
        self.card = card
        self.token = token
        self.reload = reload
        self.header = header
        self.onDone = onDone
        _live = State(initialValue: card)
    }

    private var coachFirst: String { MoveCopy.firstName(live.askedByName) }
    private var date: MoveDate? { live.movedDates.first ?? live.dates.first }
    private var pending: [MovePlayer] { live.pendingPlayers }
    private var answerable: Bool { live.isOpen && live.canAnswer && !pending.isEmpty }

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            if !live.dates.isEmpty {
                if header {
                    Text(live.dates.count > 1 ? MoveCopy.answerTitleMulti(what: MoveCopy.whatText(changesTime: live.dates[0].changesTime, changesPlace: live.dates[0].changesPlace)) : MoveCopy.answerTitle(newStartsAt: live.dates[0].new.startsAt, timeZone: live.dates[0].timezone))
                        .font(.title3.bold())
                        .accessibilityIdentifier("moveAnswers.title")
                }
                Card {
                    ForEach(Array(live.dates.enumerated()), id: \.element.id) { i, date in
                        if live.dates.count > 1 {
                            Text(MoveCopy.dateHeadline(changesTime: date.changesTime, oldStartsAt: date.old.startsAt, oldEndsAt: date.old.endsAt, newStartsAt: date.new.startsAt, newEndsAt: date.new.endsAt, timeZone: date.timezone))
                                .font(.subheadline.weight(.semibold))
                                .accessibilityIdentifier("moveAnswers.dateHead")
                        }
                        MoveChangeRows(date: date, reason: i == 0 ? live.reason : nil, note: i == 0 ? live.note : nil)
                        if let terms = termsLine(date: date) {
                            Text(terms)
                                .font(.subheadline)
                                .accessibilityIdentifier("moveAnswers.terms")
                        }
                    }
                }
                if live.dates.count > 1 {
                    Text(MoveCopy.oneAnswerCovers(count: live.dates.count))
                        .font(.subheadline)
                        .accessibilityIdentifier("moveAnswers.oneAnswer")
                }
                Text(MoveCopy.declineExplainer(ifDeclined: live.ifDeclined, kind: live.kind, playerCount: live.players.count, firstPlayerName: MoveCopy.firstName(live.players.first?.name ?? ""), dateCount: live.dates.count, lessonNoun: MoveCopy.lessonNoun(kind: live.dates[0].kind), stays: MoveCopy.oldOneText(changesTime: live.dates[0].changesTime, oldStartsAt: live.dates[0].old.startsAt, oldEndsAt: live.dates[0].old.endsAt, oldPlace: live.dates[0].old.place, timeZone: live.dates[0].timezone)))
                    .font(.subheadline)
                    .foregroundStyle(SagePaint.secondaryText)
                    .accessibilityIdentifier("moveAnswers.explainer")
            }
            if let declining, let date {
                MoveDeclineConfirm(player: declining, date: date, card: live, coachFirst: coachFirst, busy: busy,
                                   onConfirm: { Task { await send([(declining.playerId, "no")]) } },
                                   onBack: { self.declining = nil })
            } else if answerable && pending.count >= 2 {
                ForEach(pending) { player in
                    VStack(alignment: .leading, spacing: 6) {
                        Text(player.name).font(.subheadline.weight(.medium))
                        MoveYesNoSegment(choice: Binding { choices[player.playerId] } set: { choices[player.playerId] = $0; notice = nil }, playerId: player.playerId)
                    }
                    .accessibilityElement(children: .contain)
                    .accessibilityIdentifier("moveAnswers.player.\(player.playerId)")
                }
                if let notice {
                    Text(notice)
                        .font(.subheadline.weight(.medium))
                        .foregroundStyle(noticeError ? SagePaint.destructive : Color.primary)
                        .accessibilityIdentifier("moveAnswers.notice")
                }
                Button { Task { await sendAll() } } label: {
                    Text(busy ? "Sending…" : MoveCopy.sendAnswers).frame(maxWidth: .infinity)
                }
                .buttonStyle(EPButtonStyle(role: .primary))
                .disabled(busy)
                .accessibilityIdentifier("moveAnswers.send")
            } else if answerable {
                if let notice {
                    Text(notice)
                        .font(.subheadline.weight(.medium))
                        .foregroundStyle(noticeError ? SagePaint.destructive : Color.primary)
                        .accessibilityIdentifier("moveAnswers.notice")
                }
                HStack(spacing: 12) {
                    Button { Task { await sendSingle(choice: "yes") } } label: { Text(MoveCopy.acceptChange).frame(maxWidth: .infinity) }
                        .buttonStyle(EPButtonStyle(role: .primary))
                        .disabled(busy)
                        .accessibilityIdentifier("moveAnswers.accept")
                    Button { askDecline() } label: { Text(MoveCopy.decline).frame(maxWidth: .infinity) }
                        .buttonStyle(EPButtonStyle(role: .secondary))
                        .disabled(busy)
                        .accessibilityIdentifier("moveAnswers.decline")
                }
            } else {
                MoveAnswersDone(card: live, coachFirst: coachFirst)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .onChange(of: card) { _, fresh in
            live = fresh
            choices = choices.filter { id, _ in fresh.pendingPlayers.contains { $0.playerId == id } }
        }
    }

    private func termsLine(date: MoveDate) -> String? {
        guard let player = pending.first, let booking = live.booking(playerId: player.playerId, in: date),
              let long = booking.ifAccepts?.long, !long.isEmpty else { return nil }
        return long
    }

    private func sendAll() async {
        let missing = pending.filter { choices[$0.playerId] == nil }
        guard missing.isEmpty else {
            notice = MoveCopy.missingAnswers
            noticeError = true
            return
        }
        await send(pending.compactMap { player in choices[player.playerId].map { (player.playerId, $0) } })
    }

    private func sendSingle(choice: String) async {
        guard let player = pending.first else { return }
        await send([(player.playerId, choice)])
    }

    private func askDecline() {
        guard let player = pending.first else { return }
        if live.isClass || live.ifDeclined == "cancel" {
            declining = player
        } else {
            Task { await send([(player.playerId, "no")]) }
        }
    }

    private func send(_ answers: [(String, String)]) async {
        guard let date else { return }
        busy = true
        defer { busy = false }
        do throws(APIError) {
            let result = try await MoveAnswerTransport.send(api: session.api, card: live, answers: answers.map { MoveChoiceInput(playerId: $0.0, choice: $0.1) }, token: token)
            session.dataChanged()
            declining = nil
            live = result.card
            choices = [:]
            notice = nil
            let toast = MoveSettle.toast(card: result.card, date: date, coachFirst: coachFirst)
            await reload()
            onDone(toast)
        } catch {
            if MoveConflict.isConflict(error), let fresh: MoveCard = MoveConflict.card(from: error) {
                declining = nil
                if fresh.isOpen && fresh.allowed.contains("answer") && !fresh.pendingPlayers.isEmpty {
                    live = fresh
                    choices = choices.filter { id, _ in fresh.pendingPlayers.contains { $0.playerId == id } }
                    notice = MoveCopy.changedAskAgain
                    noticeError = false
                    toasts.success(MoveCopy.changedAskAgain)
                } else {
                    live = fresh
                    choices = [:]
                    let toast = MoveSettle.toast(card: fresh, date: fresh.movedDates.first ?? date, coachFirst: MoveCopy.firstName(fresh.askedByName))
                    await reload()
                    onDone(toast)
                }
            } else {
                session.handle(error)
                toasts.error(error)
            }
        }
    }
}

struct MoveYesNoSegment: View {
    @Binding var choice: String?
    let playerId: String

    var body: some View {
        HStack(spacing: 0) {
            half(title: "Yes", value: "yes")
            half(title: "No", value: "no")
        }
        .background(
            RoundedRectangle(cornerRadius: 12, style: .continuous)
                .strokeBorder(Color(hex: 0xE4E8E6), lineWidth: 1)
        )
    }

    private func half(title: String, value: String) -> some View {
        let selected = choice == value
        return Button { choice = value } label: {
            Text(title)
                .font(.subheadline.weight(.semibold))
                .foregroundStyle(selected ? Color.white : Color(hex: 0x4F7463))
                .frame(maxWidth: .infinity, minHeight: 44)
                .background(
                    RoundedRectangle(cornerRadius: 10, style: .continuous)
                        .fill(selected ? Color(hex: 0x4F7463) : Color.clear)
                )
                .padding(4)
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier("moveAnswers.choice.\(playerId).\(value)")
    }
}

struct MoveChangeRows: View {
    let date: MoveDate
    let reason: MoveReason?
    let note: String?

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            if date.changesTime {
                row(label: MoveCopy.currentTime, value: MoveWhen.dayTime(date.old.startsAt, timeZone: date.timezone), crossed: true, id: "moveAnswers.oldTime")
                row(label: MoveCopy.newTime, value: MoveWhen.dayTime(date.new.startsAt, timeZone: date.timezone), highlighted: true, id: "moveAnswers.newTime")
            }
            if date.changesPlace {
                row(label: MoveCopy.currentPlace, value: date.old.place ?? "", crossed: true, id: "moveAnswers.oldPlace")
                row(label: MoveCopy.newPlace, value: date.new.place ?? "", highlighted: true, id: "moveAnswers.newPlace")
            }
            if let reason {
                HStack(spacing: 8) {
                    Text(MoveCopy.reason).font(.subheadline).foregroundStyle(SagePaint.secondaryText)
                    Spacer(minLength: 8)
                    Image(systemName: MoveReasonIcon.symbol(key: reason.key))
                        .foregroundStyle(SagePaint.secondaryText)
                        .accessibilityHidden(true)
                    Text(reason.label).font(.subheadline.weight(.medium))
                }
                .accessibilityElement(children: .combine)
                .accessibilityIdentifier("moveAnswers.reason")
                if let note, !note.isEmpty {
                    Text(note)
                        .font(.subheadline)
                        .foregroundStyle(SagePaint.secondaryText)
                        .accessibilityIdentifier("moveAnswers.note")
                }
            }
        }
    }

    private func row(label: String, value: String, crossed: Bool = false, highlighted: Bool = false, id: String) -> some View {
        HStack(spacing: 8) {
            Text(label).font(.subheadline).foregroundStyle(SagePaint.secondaryText)
            Spacer(minLength: 8)
            Text(value)
                .font(.subheadline.weight(.medium))
                .strikethrough(crossed)
                .padding(.horizontal, highlighted ? 8 : 0)
                .padding(.vertical, highlighted ? 1 : 0)
                .background(highlighted ? Color(hex: 0xFFF0CC) : Color.clear, in: RoundedRectangle(cornerRadius: 7))
                .foregroundStyle(highlighted ? Color(hex: 0x3D2800) : Color.primary)
        }
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier(id)
    }
}

struct MoveDeclineConfirm: View {
    let player: MovePlayer
    let date: MoveDate
    let card: MoveCard
    let coachFirst: String
    let busy: Bool
    let onConfirm: () -> Void
    let onBack: () -> Void

    private var firstName: String { MoveCopy.firstName(player.name) }
    private func back(date: MoveDate) -> String {
        guard let booking = card.booking(playerId: player.playerId, in: date) else { return "" }
        return MoveMoneyText.text(back: booking.back, coachFirst: coachFirst, done: false)
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            if card.isClass {
                Text(MoveCopy.cantMakeTitle(newStartsAt: date.new.startsAt, timeZone: date.timezone))
                    .font(.title3.bold())
                    .accessibilityIdentifier("moveAnswers.declineTitle")
                ForEach(card.dates) { d in
                    if card.dates.count > 1 {
                        Text(MoveCopy.dateHeadline(changesTime: d.changesTime, oldStartsAt: d.old.startsAt, oldEndsAt: d.old.endsAt, newStartsAt: d.new.startsAt, newEndsAt: d.new.endsAt, timeZone: d.timezone))
                            .font(.subheadline.weight(.semibold))
                            .accessibilityIdentifier("moveAnswers.declineHead")
                    }
                    Text(MoveCopy.classDeclineOff(name: firstName, back: back(date: d)))
                        .font(.subheadline)
                        .accessibilityIdentifier("moveAnswers.declineOff")
                    Text(MoveCopy.classDeclineStays(name: firstName, oldStartsAt: d.old.startsAt, timeZone: d.timezone))
                        .font(.subheadline)
                        .accessibilityIdentifier("moveAnswers.declineStays")
                }
                Button { onConfirm() } label: { Text(busy ? "Sending…" : MoveCopy.declineFor(name: firstName)).frame(maxWidth: .infinity) }
                    .buttonStyle(EPButtonStyle(role: .primary))
                    .disabled(busy)
                    .accessibilityIdentifier("moveAnswers.declineConfirm")
            } else {
                Text(MoveCopy.oneDeclineCancelTitle(count: card.dates.count, noun: MoveCopy.noun(kind: date.kind)))
                    .font(.title3.bold())
                    .accessibilityIdentifier("moveAnswers.declineTitle")
                if card.dates.count > 1 {
                    Text(MoveCopy.declineMultiIntro(coachFirst: coachFirst, what: MoveCopy.whatText(changesTime: date.changesTime, changesPlace: date.changesPlace), count: card.dates.count))
                        .font(.subheadline)
                        .accessibilityIdentifier("moveAnswers.declineIntro")
                }
                ForEach(card.dates) { d in
                    if card.dates.count > 1 {
                        Text(MoveCopy.dateHeadline(changesTime: d.changesTime, oldStartsAt: d.old.startsAt, oldEndsAt: d.old.endsAt, newStartsAt: d.new.startsAt, newEndsAt: d.new.endsAt, timeZone: d.timezone))
                            .font(.subheadline.weight(.semibold))
                            .accessibilityIdentifier("moveAnswers.declineHead")
                    }
                    let line = back(date: d)
                    if !line.isEmpty {
                        Text(line)
                            .font(.subheadline)
                            .accessibilityIdentifier("moveAnswers.declineOff")
                    }
                }
                Button { onConfirm() } label: { Text(busy ? "Sending…" : MoveCopy.oneDeclineCancel(count: card.dates.count, noun: MoveCopy.noun(kind: date.kind))).frame(maxWidth: .infinity) }
                    .buttonStyle(EPButtonStyle(role: .primary))
                    .disabled(busy)
                    .accessibilityIdentifier("moveAnswers.declineConfirm")
            }
            Button { onBack() } label: { Text(MoveCopy.goBack).frame(maxWidth: .infinity) }
                .buttonStyle(EPButtonStyle(role: .secondary))
                .disabled(busy)
                .accessibilityIdentifier("moveAnswers.declineBack")
        }
    }
}

struct MoveAnswersDone: View {
    let card: MoveCard
    let coachFirst: String
    @Environment(Navigator.self) private var navigator
    @Environment(SessionStore.self) private var session

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            ForEach(lines, id: \.self) { line in
                Text(line).font(.subheadline)
            }
            if card.state == "replaced", let next = card.replacedBy {
                Button(MoveCopy.openNewRequest) {
                    navigator.open(.moveAnswers(changeId: next), isProvider: session.account?.isProvider ?? false)
                }
                .buttonStyle(EPButtonStyle(role: .secondary))
                .accessibilityIdentifier("moveAnswers.openNew")
            }
        }
        .accessibilityIdentifier("moveAnswers.done")
    }

    private var lines: [String] {
        guard let date = card.movedDates.first ?? card.dates.first else { return [] }
        let noun = card.isClass ? "class" : MoveCopy.noun(kind: date.kind)
        switch (card.state, card.endReason) {
        case ("open", _):
            if let line = MoveCopy.answeredWaitingLine(kind: card.kind, pending: card.pendingPlayers.count,
                                                       yes: card.players.filter({ $0.answer == "yes" }).map({ MoveCopy.firstName($0.name) }),
                                                       no: card.players.filter({ $0.answer == "no" }).map({ MoveCopy.firstName($0.name) }),
                                                       coachFirst: coachFirst) {
                return [line]
            }
            return []
        case ("applied", _):
            return card.players.compactMap { player in
                guard let booking = card.booking(playerId: player.playerId, in: date) else { return nil }
                if booking.state == "off" {
                    let what = date.changesPlace && !date.changesTime ? "place" : "time"
                    return MoveCopy.offLine(name: MoveCopy.firstName(player.name), noun: noun, what: what,
                                            back: MoveMoneyText.text(back: booking.back, coachFirst: coachFirst, done: true))
                }
                if player.answer == "yes" {
                    return MoveCopy.acceptedLine(noun: noun, day: date)
                }
                return nil
            }
        case ("ended", "kept"):
            return [MoveCopy.keptToast(oldStart: date.old.startsAt, oldEnd: date.old.endsAt, timeZone: date.timezone, coachFirst: coachFirst)]
        case ("ended", "expired"):
            return ["No answer in time. The \(noun) stays at \(MoveWhen.dayRange(start: date.old.startsAt, end: date.old.endsAt, timeZone: date.timezone))."]
        case ("ended", "declined") where card.isClass:
            return [MoveCopy.staysToast(oldStart: date.old.startsAt, timeZone: date.timezone, coachFirst: coachFirst)]
        case ("ended", _):
            return [MoveCopy.oneDeclinedKept(day: date, coachFirst: coachFirst)]
        case ("replaced", _):
            return ["This request was replaced by a newer one."]
        default:
            return []
        }
    }
}

enum MoveSettle {    static func toast(card: MoveCard, date: MoveDate, coachFirst: String) -> String {
        let zone = date.timezone
        switch (card.state, card.endReason) {
        case ("applied", _):
            return MoveCopy.appliedToast(card: card, date: date, coachFirst: coachFirst)
        case ("open", _):
            return MoveCopy.waitingToast(coachFirst: coachFirst)
        case ("ended", "kept"):
            return MoveCopy.keptToast(oldStart: date.old.startsAt, oldEnd: date.old.endsAt, timeZone: zone, coachFirst: coachFirst)
        case ("ended", "declined") where card.isClass:
            return MoveCopy.staysToast(oldStart: date.old.startsAt, timeZone: zone, coachFirst: coachFirst)
        case ("ended", "declined") where date.state == "cancelled":
            return MoveCopy.cancelledTold(coachFirst: coachFirst)
        case ("ended", "declined"):
            return MoveCopy.oneDeclinedKept(day: date, coachFirst: coachFirst)
        case ("ended", "expired"):
            let noun = card.isClass ? "class" : MoveCopy.noun(kind: date.kind)
            return "No answer in time. The \(noun) stays at \(MoveWhen.dayRange(start: date.old.startsAt, end: date.old.endsAt, timeZone: zone))."
        default:
            return MoveCopy.changedAskAgain
        }
    }
}

struct MoveRequestBox: View {
    let card: MoveCard
    let token: String?
    let sessionTitle: String
    let reload: @MainActor () async -> Void
    let onCant: () -> Void
    @Environment(SessionStore.self) private var session
    @Environment(Toasts.self) private var toasts
    @State private var showSheet = false
    @State private var busy = false

    private var coachFirst: String { MoveCopy.firstName(card.askedByName) }
    private var date: MoveDate? { card.movedDates.first ?? card.dates.first }
    private var pending: [MovePlayer] { card.pendingPlayers }
    private var answerable: Bool { card.isOpen && card.canAnswer && !pending.isEmpty }
    private var allAnswered: Bool { card.isOpen && pending.isEmpty && card.players.contains { $0.answer == "yes" || $0.answer == "no" } }
    private var told: [MovePlayer] { card.players.filter { $0.answer == "told" } }

    var body: some View {
        Card {
            if card.state == "applied", !told.isEmpty {
                if let date {
                    MoveChangeRows(date: date, reason: card.reason, note: card.note)
                }
                MoveAnswersDone(card: card, coachFirst: coachFirst)
                HStack(spacing: 12) {
                    Button { Task { await ok() } } label: { Text(busy ? "Sending…" : MoveCancelCopy.ok).frame(maxWidth: .infinity) }
                        .buttonStyle(EPButtonStyle(role: .primary))
                        .disabled(busy)
                        .accessibilityIdentifier("moveRequest.ok")
                    Button { onCant() } label: { Text(MoveCancelCopy.cantMakeIt).frame(maxWidth: .infinity) }
                        .buttonStyle(EPButtonStyle(role: .destructive))
                        .disabled(busy)
                        .accessibilityIdentifier("moveRequest.cant")
                }
            } else if allAnswered, card.kind != "one_on_one", !card.movedDates.isEmpty {
                MoveAnswersDone(card: card, coachFirst: coachFirst)
                ForEach(Array(card.movedDates.enumerated()), id: \.element.id) { i, date in
                    MoveChangeRows(date: date, reason: i == 0 ? card.reason : nil, note: i == 0 ? card.note : nil)
                }
            } else {
                let dates = card.movedDates
                if !dates.isEmpty {
                    let first = dates[0]
                    let single = pending.count == 1 ? pending[0] : nil
                    Text(MoveCopy.wantsToMoveBox(coachFirst: coachFirst, noun: card.isClass ? "class" : MoveCopy.noun(kind: first.kind)))
                        .font(.subheadline.weight(.semibold))
                        .accessibilityIdentifier("moveRequest.title")
                    ForEach(Array(dates.enumerated()), id: \.element.id) { i, date in
                        if dates.count > 1 {
                            Text(MoveCopy.dateHeadline(changesTime: date.changesTime, oldStartsAt: date.old.startsAt, oldEndsAt: date.old.endsAt, newStartsAt: date.new.startsAt, newEndsAt: date.new.endsAt, timeZone: date.timezone))
                                .font(.subheadline.weight(.semibold))
                                .accessibilityIdentifier("moveRequest.dateHead")
                        }
                        MoveChangeRows(date: date, reason: i == 0 ? card.reason : nil, note: i == 0 ? card.note : nil)
                        if let terms = termsLine(date: date) {
                            Text(terms)
                                .font(.subheadline)
                                .accessibilityIdentifier("moveRequest.terms")
                        }
                    }
                    if dates.count > 1 {
                        Text(MoveCopy.oneAnswerCovers(count: dates.count))
                            .font(.subheadline)
                            .accessibilityIdentifier("moveRequest.oneAnswer")
                    }
                    if card.isOpen, single == nil || card.kind != "one_on_one" {
                        Text(MoveCopy.declineExplainer(ifDeclined: card.ifDeclined, kind: card.kind, playerCount: card.players.count, firstPlayerName: MoveCopy.firstName(card.players.first?.name ?? ""), dateCount: dates.count, lessonNoun: MoveCopy.lessonNoun(kind: first.kind), stays: MoveCopy.oldOneText(changesTime: first.changesTime, oldStartsAt: first.old.startsAt, oldEndsAt: first.old.endsAt, oldPlace: first.old.place, timeZone: first.timezone)))
                            .font(.subheadline)
                            .foregroundStyle(SagePaint.secondaryText)
                            .accessibilityIdentifier("moveRequest.explainer")
                    }
                    if card.isOpen {
                        Text(MoveCopy.deadlineLine(answerBy: card.answerBy, timeZone: first.timezone, kind: card.kind, dateKind: first.kind, changesTime: first.changesTime, lessonNoun: MoveCopy.lessonNoun(kind: first.kind)))
                            .font(.subheadline)
                            .foregroundStyle(SagePaint.secondaryText)
                            .accessibilityIdentifier("moveRequest.deadline")
                    }
                }
                if answerable && pending.count >= 2 {
                    Button { showSheet = true } label: { Text(MoveCopy.answerEachChild).frame(maxWidth: .infinity) }
                        .buttonStyle(EPButtonStyle(role: .primary))
                        .accessibilityIdentifier("moveRequest.answer")
                } else if answerable {
                    HStack(spacing: 12) {
                        Button { Task { await accept() } } label: { Text(busy ? "Sending…" : MoveCopy.acceptChange).frame(maxWidth: .infinity) }
                            .buttonStyle(EPButtonStyle(role: .primary))
                            .disabled(busy)
                            .accessibilityIdentifier("moveRequest.accept")
                        Button { showSheet = true } label: { Text(MoveCopy.decline).frame(maxWidth: .infinity) }
                            .buttonStyle(EPButtonStyle(role: .secondary))
                            .disabled(busy)
                            .accessibilityIdentifier("moveRequest.decline")
                    }
                } else {
                    MoveAnswersDone(card: card, coachFirst: coachFirst)
                }
            }
        }
        .accessibilityIdentifier("moveRequest.box")
        .sheet(isPresented: $showSheet) {
            MoveAnswersSheet(card: card, token: token, reload: reload)
        }
    }

    private func termsLine(date: MoveDate) -> String? {
        guard let player = pending.first, let booking = card.booking(playerId: player.playerId, in: date),
              let long = booking.ifAccepts?.long, !long.isEmpty else { return nil }
        return long
    }

    private func accept() async {        guard let date, let player = pending.first else { return }
        busy = true
        defer { busy = false }
        do throws(APIError) {
            let result = try await MoveAnswerTransport.send(api: session.api, card: card, answers: [MoveChoiceInput(playerId: player.playerId, choice: "yes")], token: token)
            session.dataChanged()
            let toast = MoveSettle.toast(card: result.card, date: date, coachFirst: coachFirst)
            await reload()
            toasts.success(toast)
        } catch {
            if MoveConflict.isConflict(error), let fresh: MoveCard = MoveConflict.card(from: error) {
                if fresh.isOpen && fresh.allowed.contains("answer") && !fresh.pendingPlayers.isEmpty {
                    await reload()
                    toasts.success(MoveCopy.changedAskAgain)
                } else {
                    let toast = MoveSettle.toast(card: fresh, date: fresh.movedDates.first ?? date, coachFirst: MoveCopy.firstName(fresh.askedByName))
                    await reload()
                    toasts.success(toast)
                }
            } else {
                session.handle(error)
                toasts.error(error)
            }
        }
    }

    private func ok() async {
        guard let date else { return }
        busy = true
        defer { busy = false }
        do throws(APIError) {
            let result: MoveStatusResult = try await session.api.run(.okMoveRequest,
                MoveOkInput(changeId: card.changeId, token: token, version: card.version, playerIds: told.map(\.playerId)),
                idempotencyKey: UUID().uuidString.lowercased())
            session.dataChanged()
            _ = result
            let toast = MoveCancelCopy.staysBooked(names: told.map { MoveCopy.firstName($0.name) })
            await reload()
            toasts.success(toast)
        } catch {
            if MoveConflict.isConflict(error), let fresh: MoveCard = MoveConflict.card(from: error) {
                if fresh.isOpen && fresh.allowed.contains("answer") && !fresh.pendingPlayers.isEmpty {
                    await reload()
                    toasts.success(MoveCopy.changedAskAgain)
                } else {
                    let toast = MoveSettle.toast(card: fresh, date: fresh.movedDates.first ?? date, coachFirst: MoveCopy.firstName(fresh.askedByName))
                    await reload()
                    toasts.success(toast)
                }
            } else {
                session.handle(error)
                toasts.error(error)
            }
        }
    }
}
