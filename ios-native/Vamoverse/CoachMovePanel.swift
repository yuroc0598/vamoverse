import SwiftUI
import VamoKit

struct CoachMovePanel: View {
    let card: MoveCard
    let sessionKind: String
    let timeZone: String
    let token: String?
    let reload: @MainActor () async -> Void
    let onDone: (String) -> Void
    let onChangeRequest: () -> Void
    @Environment(SessionStore.self) private var session
    @Environment(Toasts.self) private var toasts
    @State private var live: MoveCard
    @State private var askingMoveNow = false
    @State private var askingDeclineCancel = false
    @State private var busy = false

    init(card: MoveCard, sessionKind: String, sessionTitle: String = "", timeZone: String, token: String? = nil, reload: @escaping @MainActor () async -> Void, onDone: @escaping (String) -> Void, onChangeRequest: @escaping () -> Void) {
        self.card = card; self.sessionKind = sessionKind
        self.timeZone = timeZone; self.token = token
        self.reload = reload; self.onDone = onDone; self.onChangeRequest = onChangeRequest
        _live = State(initialValue: card)
    }

    private var camp: Bool { sessionKind == "camp" }
    private var noun: String {
        guard let kind = live.dates.first?.kind else { return "lesson" }
        return kind == "hitting" ? "session" : "lesson"
    }

    private var first: String { MoveCopy.firstName(live.players.first?.name ?? live.askedByName) }

    var body: some View {
        Group {
            if live.state == "replaced" {
                EmptyView()
            } else if live.state == "applied" || live.state == "ended" {
                outcomeBox
            } else if live.askedBy == "player", live.allowed.contains("answer") {
                if askingDeclineCancel, live.dates.first != nil {
                    declineCancelBox
                } else {
                    askBox
                }
            } else {
                waitingBox
            }
        }
    }

    private var outcomeBox: some View {
        let moved = live.state == "applied"
        return VStack(alignment: .leading, spacing: 8) {
            VStack(alignment: .leading, spacing: 4) {
                ForEach(Array(MoveCoachCopy.outcomeLines(card: live).enumerated()), id: \.offset) { _, line in
                    Text(line)
                        .font(.subheadline.weight(.medium))
                }
            }
            .padding(16)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(moved ? Color(hex: 0xEEF6F1) : Color(hex: 0xEFF2F4))
            .clipShape(RoundedRectangle(cornerRadius: 16))
            .accessibilityIdentifier("coachMove.outcome")
            if moved {
                CoachMoveReasonLine(reason: live.reason, note: live.note)
            }
        }
    }

    private var askBox: some View {
        Card {
            Text(MoveCoachCopy.wantsToMove(name: first, noun: noun))
                .font(.headline)
                .accessibilityIdentifier("coachMove.wantsToMove")
            ForEach(live.dates) { date in
                CoachMoveChangeRows(changes: Array(date.changes), old: date.old, new: date.new, timeZone: date.timezone)
            }
            CoachMoveReasonLine(reason: live.reason, note: live.note)
            if let date = live.dates.first {
                Text(MoveCoachCopy.pendingSingleText(askedBy: live.askedBy, name: first, noun: noun, ifDeclined: live.ifDeclined, old: date.old, timeZone: date.timezone))
                    .font(.subheadline)
                    .foregroundStyle(SagePaint.secondaryText)
                    .accessibilityIdentifier("coachMove.askTerms")
                Text(MoveCoachCopy.deadlineLine(oneOnOne: !live.isClass, hitting: date.kind == "hitting", camp: camp, answerBy: live.answerBy, timeZone: timeZone))
                    .font(.subheadline)
                    .foregroundStyle(SagePaint.secondaryText)
                    .accessibilityIdentifier("coachMove.askDeadline")
            }
            HStack(spacing: 8) {
                MoveBoxButton(title: busy ? "Sending…" : MoveCoachCopy.acceptChange, style: .green, disabled: busy) { Task { await answer(choice: "yes") } }
                    .accessibilityIdentifier("coachMove.accept")
                MoveBoxButton(title: busy ? "Sending…" : MoveCoachCopy.decline, style: .green, disabled: busy) {
                    if live.ifDeclined == "cancel" { askingDeclineCancel = true } else { Task { await answer(choice: "no") } }
                }
                .accessibilityIdentifier("coachMove.decline")
            }
        }
    }

    private var declineCancelBox: some View {
        Group {
            if let date = live.dates.first {
                Card {
                    Text(MoveCoachCopy.declineCancelTitle(name: first, noun: noun))
                        .font(.headline)
                        .accessibilityIdentifier("coachMove.declineCancelTitle")
                    Text(MoveCoachCopy.declineCancelBody(name: first, noun: noun, what: MoveCoachCopy.whatText(changesTime: date.changesTime, changesPlace: date.changesPlace), old: date.old, timeZone: date.timezone))
                        .font(.subheadline)
                        .foregroundStyle(SagePaint.secondaryText)
                        .accessibilityIdentifier("coachMove.declineCancelBody")
                    Text(MoveCoachCopy.declineCancelMoney(name: first))
                        .font(.subheadline)
                        .foregroundStyle(SagePaint.secondaryText)
                        .accessibilityIdentifier("coachMove.declineCancelMoney")
                    HStack(spacing: 8) {
                        MoveBoxButton(title: busy ? "Sending…" : "Decline and cancel \(noun)", style: .red, disabled: busy) { Task { await answer(choice: "no") } }
                            .accessibilityIdentifier("coachMove.declineCancelGo")
                        MoveBoxButton(title: MoveCoachCopy.goBack, style: .green, disabled: busy) { askingDeclineCancel = false }
                            .accessibilityIdentifier("coachMove.declineCancelBack")
                    }
                }
            }
        }
    }

    private var waitingBox: some View {
        Card {
            Text(MoveCoachCopy.pendingHeading(card: live))
                .font(.headline)
                .accessibilityIdentifier("coachMove.waiting")
            ForEach(live.dates) { date in
                CoachMoveChangeRows(changes: Array(date.changes), old: date.old, new: date.new, timeZone: date.timezone)
            }
            CoachMoveReasonLine(reason: live.reason, note: live.note)
            if live.isClass {
                Text(camp ? MoveCoachCopy.campPanelTerms() : MoveCoachCopy.classPanelTerms)
                    .font(.subheadline)
                    .foregroundStyle(SagePaint.secondaryText)
                    .accessibilityIdentifier("coachMove.terms")
            } else if let date = live.dates.first {
                Text(MoveCoachCopy.pendingSingleText(askedBy: live.askedBy, name: first, noun: noun, ifDeclined: live.ifDeclined, old: date.old, timeZone: date.timezone))
                    .font(.subheadline)
                    .foregroundStyle(SagePaint.secondaryText)
                    .accessibilityIdentifier("coachMove.terms")
            }
            Text(MoveCoachCopy.deadlineLine(oneOnOne: !live.isClass, hitting: live.dates.first?.kind == "hitting", camp: camp, answerBy: live.answerBy, timeZone: timeZone))
                .font(.subheadline)
                .foregroundStyle(SagePaint.secondaryText)
                .accessibilityIdentifier("coachMove.deadline")
            if live.isClass {
                DisclosureGroup(MoveCoachCopy.whoAnswered) {
                    ForEach(live.players) { player in
                        Text("\(player.name) · \(MoveCoachCopy.answerWord(player.answer))")
                            .font(.subheadline)
                            .accessibilityIdentifier("coachMove.who.\(player.playerId)")
                    }
                }
                .font(.subheadline)
                .accessibilityIdentifier("coachMove.whoAnswered")
            }
            if askingMoveNow {
                CoachMoveNowBox(card: live, camp: camp, token: token, reload: reload, onDone: { toast in
                    askingMoveNow = false
                    onDone(toast)
                }, onBack: {
                    askingMoveNow = false
                })
            } else {
                if live.isClass, live.allowed.contains("move_now") {
                    MoveBoxButton(title: MoveCoachCopy.moveNow, style: .green, disabled: busy) { askingMoveNow = true }
                        .accessibilityIdentifier("coachMove.panelMoveNow")
                }
                HStack(spacing: 8) {
                    if live.allowed.contains("change") {
                        MoveBoxButton(title: MoveCoachCopy.changeRequest, style: .green, disabled: busy) { onChangeRequest() }
                            .accessibilityIdentifier("coachMove.change")
                    }
                    if live.allowed.contains("retract") {
                        MoveBoxButton(title: MoveCoachCopy.keepLabel(count: live.dates.count, changesTime: live.dates.first?.changesTime ?? true, changesPlace: live.dates.first?.changesPlace ?? false), style: .green, disabled: busy) { Task { await retract() } }
                            .accessibilityIdentifier("coachMove.keep")
                    }
                }
            }
        }
    }

    private func retract() async {
        busy = true
        defer { busy = false }
        do throws(APIError) {
            let result: CoachMoveResult = try await session.api.run(.retractCoachMoveRequest, CoachMoveRetractInput(changeId: live.changeId, version: live.version), idempotencyKey: UUID().uuidString.lowercased())
            session.dataChanged()
            await reload()
            if let card = result.card {
                onDone(MoveCoachCopy.keptLine(card: card))
            } else {
                onDone(MoveCoachCopy.keptLine(card: live))
            }
        } catch {
            session.handle(error)
            toasts.error(error)
        }
    }

    private func answer(choice: String) async {
        busy = true
        defer { busy = false }
        do throws(APIError) {
            let result: MoveStatusResult = try await session.api.run(.answerCoachMoveRequest, CoachMoveAnswerInput(changeId: live.changeId, version: live.version, choice: choice), idempotencyKey: UUID().uuidString.lowercased())
            session.dataChanged()
            askingDeclineCancel = false
            await reload()
            if choice == "yes", let card = result.card {
                onDone(MoveCoachCopy.movedLine(card: card))
            } else if choice == "no", let card = result.card, card.state == "ended" || card.endReason == "declined" {
                if card.ifDeclined == "cancel" {
                    onDone("Cancelled. Everyone involved was told.")
                } else {
                    onDone(MoveCoachCopy.stayedLine(card: card))
                }
            } else if choice == "no" {
                onDone(MoveCoachCopy.stayedLine(card: live))
            } else {
                onDone(MoveCoachCopy.movedLine(card: live))
            }
        } catch {
            session.handle(error)
            toasts.error(error)
        }
    }
}

struct CoachMoveNowBox: View {
    let card: MoveCard
    let camp: Bool
    let token: String?
    let reload: @MainActor () async -> Void
    let onDone: (String) -> Void
    let onBack: () -> Void
    @Environment(SessionStore.self) private var session
    @Environment(Toasts.self) private var toasts
    @State private var live: MoveCard
    @State private var seen: Int
    @State private var changed: String?
    @State private var busy = false

    init(card: MoveCard, camp: Bool, token: String? = nil, reload: @escaping @MainActor () async -> Void, onDone: @escaping (String) -> Void, onBack: @escaping () -> Void) {
        self.card = card; self.camp = camp; self.token = token
        self.reload = reload; self.onDone = onDone; self.onBack = onBack
        _live = State(initialValue: card)
        _seen = State(initialValue: card.counts.accepted + card.counts.declined)
    }

    var body: some View {
        MoveQuestionBox(title: MoveCoachCopy.moveNowQuestion(count: live.dates.count, camp: camp), titleId: "coachMove.nowTitle") {
            ForEach(live.dates) { date in
                CoachMoveChangeRows(changes: Array(date.changes), old: date.old, new: date.new, timeZone: date.timezone)
            }
            ForEach(Array(MoveCoachCopy.moveNowPlayerLines(players: live.players).enumerated()), id: \.offset) { _, line in
                Text(line)
                    .font(.subheadline)
                    .foregroundStyle(SagePaint.secondaryText)
            }
            CoachMoveReasonLine(reason: live.reason, note: live.note)
            if let changed {
                MoveWhatChangedBox(text: changed)
            }
            HStack(spacing: 8) {
                MoveBoxButton(title: busy ? "Sending…" : MoveCoachCopy.moveNow, style: .green, disabled: busy) { Task { await move() } }
                    .accessibilityIdentifier("coachMove.nowGo")
                MoveBoxButton(title: MoveCoachCopy.back, style: .green, disabled: busy) { onBack() }
                    .accessibilityIdentifier("coachMove.nowBack")
            }
        }
    }

    private func move() async {
        busy = true
        defer { busy = false }
        do throws(APIError) {
            let result: CoachMoveResult = try await session.api.run(.coachMoveNowOpen, CoachMoveNowOpenInput(changeId: live.changeId, version: live.version, seenAnswered: seen), idempotencyKey: UUID().uuidString.lowercased())
            session.dataChanged()
            await reload()
            if let card = result.card {
                onDone(MoveCoachCopy.outcomeLines(card: card).joined(separator: " "))
            } else {
                onDone(MoveCoachCopy.moved)
            }
        } catch {
            if MoveConflict.isConflict(error), let fresh: MoveCard = MoveConflict.card(from: error) {
                changed = MoveCoachCopy.moveNowChangedLine(before: live, fresh: fresh)
                seen = fresh.counts.accepted + fresh.counts.declined
                live = fresh
            } else if MoveConflict.isConflict(error) {
                changed = "Nothing moved yet."
            } else {
                session.handle(error)
                toasts.error(error)
            }
        }
    }
}
