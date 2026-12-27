import SwiftUI
import VamoKit

enum MoveCardPlacement {
    case chat
    case todo
}

private enum MovePaint {
    static let bandWait = Color(hex: 0xFFE1A3)
    static let bandDone = Color(hex: 0xD6EFDF)
    static let bandOff = Color(hex: 0xECEFF0)
    static let bandWaitInk = Color(hex: 0x5A3A00)
    static let bandDoneInk = Color(hex: 0x1F4A35)
    static let bandOffInk = Color(hex: 0x454C50)
    static let edgeWait = Color(hex: 0xE8B64C)
    static let edgeDone = Color(hex: 0x9CCFB1)
    static let edgeOff = Color(hex: 0xD5DADB)
    static let chipNew = Color(hex: 0xFFF0CC)
    static let chipNewEdge = Color(hex: 0xEDC873)
    static let chipDone = Color(hex: 0xE3F4EA)
    static let chipDoneEdge = Color(hex: 0xA9D6BB)
    static let mainChat = Color(hex: 0x426D57)
    static let lineBorder = Color(hex: 0xCCDCD3)
    static let buttonRule = Color(hex: 0xE3EBE6)
    static let dueInk = Color(hex: 0x8A3412)
    static let dueFill = Color(hex: 0xFBE9E2)
    static let dueCalmInk = Color(hex: 0x3C4448)
    static let dueCalmFill = Color(hex: 0xEEF1F0)
    static let leafYellow = Color(hex: 0xFFE9B0)

    static func edge(_ tone: String) -> Color {
        switch tone {
        case "wait": return edgeWait
        case "done": return edgeDone
        default: return edgeOff
        }
    }

    static func band(_ tone: String) -> (fill: Color, ink: Color) {
        switch tone {
        case "wait": return (bandWait, bandWaitInk)
        case "done": return (bandDone, bandDoneInk)
        default: return (bandOff, bandOffInk)
        }
    }
}

private struct MoveRunner {
    let session: SessionStore
    let toasts: Toasts
    let navigator: Navigator

    @MainActor
    func sendAnswers(card: MoveCard, answers: [MoveChoiceInput]) async -> MoveCard {
        do {
            let result = try await MoveAnswerTransport.send(api: session.api, card: card, answers: answers, token: nil)
            session.dataChanged()
            return result.card
        } catch {
            return stale(error, card: card)
        }
    }

    @MainActor
    func sendCoachAnswer(card: MoveCard, choice: String) async -> MoveCard {
        do {
            let result: MoveStatusResult = try await session.api.run(.answerCoachMoveRequest, CoachMoveAnswerInput(changeId: card.changeId, version: card.version, choice: choice), idempotencyKey: UUID().uuidString.lowercased())
            session.dataChanged()
            return result.card ?? card
        } catch {
            return stale(error, card: card)
        }
    }

    @MainActor
    func sendOk(card: MoveCard, playerIds: [String]) async -> MoveCard {
        do {
            let result: MoveStatusResult = try await session.api.run(.okMoveRequest,
                                                                     MoveOkInput(changeId: card.changeId, version: card.version, playerIds: playerIds),
                                                                     idempotencyKey: UUID().uuidString.lowercased())
            session.dataChanged()
            return result.card ?? card
        } catch {
            return stale(error, card: card)
        }
    }

    @MainActor
    func sendCantMakeIt(card: MoveCard, playerIds: [String]) async -> MoveCard {
        do {
            let result: MoveStatusResult = try await session.api.run(.cantMakeItMoveRequest,
                                                                     MoveCantMakeItInput(changeId: card.changeId, version: card.version, playerIds: playerIds),
                                                                     idempotencyKey: UUID().uuidString.lowercased())
            session.dataChanged()
            return result.card ?? card
        } catch {
            return stale(error, card: card)
        }
    }

    @MainActor
    private func stale(_ error: Error, card: MoveCard) -> MoveCard {
        guard let api = error as? APIError else {
            session.handle(APIError(code: "network", message: "Please try again.", status: 0))
            return card
        }
        if api.status == 409 {
            let open = card.dates.filter { $0.state == "open" }.count
            toasts.warn(MoveCardStale.copy(reason: api.reason, openDates: open), seconds: 6)
            session.dataChanged()
            return MoveCardStale.currentCard(from: api) ?? card
        }
        session.handle(api)
        toasts.error(api)
        return card
    }

    @MainActor
    func openAnswers(changeId: String, isProvider: Bool) {
        navigator.open(AppLink.parse("/moves/\(changeId)/answers"), isProvider: isProvider)
    }

    @MainActor
    func openTarget(card: MoveCard, isProvider: Bool) {
        if let link = MoveCardShown.target(card: card) { navigator.open(link, isProvider: isProvider) }
    }
}

struct MoveCardView: View {
    let card: MoveCard
    let otherName: String?
    let inClassChat: Bool
    let viewerIsCoach: Bool
    let openMine: Bool
    let idPrefix: String
    let reload: (@MainActor () async -> Void)?
    @Environment(SessionStore.self) private var session
    @Environment(Toasts.self) private var toasts
    @Environment(Navigator.self) private var navigator
    @State private var current: MoveCard
    @State private var busy = false
    @State private var showCant = false

    init(card: MoveCard, otherName: String?, inClassChat: Bool, viewerIsCoach: Bool, openMine: Bool, idPrefix: String, reload: (@MainActor () async -> Void)? = nil) {
        self.card = card
        self.otherName = otherName
        self.inClassChat = inClassChat
        self.viewerIsCoach = viewerIsCoach
        self.openMine = openMine
        self.idPrefix = idPrefix
        self.reload = reload
        _current = State(initialValue: card)
    }

    private var zone: TimeZone { MoveCardShown.zone(card: current, fallback: TimeZone(identifier: defaultTimeZone) ?? .current) }

    private var shown: MoveCardShown.Shown {
        MoveCardShown.shown(card: current, otherName: otherName, inClassChat: inClassChat, viewerIsCoach: viewerIsCoach, openMine: openMine, now: Business.now(), fallbackZone: TimeZone(identifier: defaultTimeZone) ?? .current)
    }

    private var runner: MoveRunner { MoveRunner(session: session, toasts: toasts, navigator: navigator) }

    var body: some View {
        VStack(spacing: 0) {
            band
            if current.state == "replaced" {
                VStack(alignment: .leading, spacing: 8) {
                    titleRow
                    answerRow
                }
                .padding(14)
            } else {
                VStack(alignment: .leading, spacing: 8) {
                    titleRow
                    timeRows
                    placeRows
                    if let multi = shown.multiDatesLine { Text(multi).font(.system(size: 13)).epText(.secondary) }
                    reasonRow
                    if let terms = shown.terms { Text(terms).font(.system(size: 13)).epText(.secondary) }
                    answerRow
                    if !shown.buttons.isEmpty {
                        Rectangle().fill(MovePaint.buttonRule).frame(height: 1).padding(.top, 4)
                        buttonRow
                    }
                }
                .padding(14)
            }
        }
        .frame(maxWidth: 272, alignment: .leading)
        .background(EP.white, in: RoundedRectangle(cornerRadius: 16))
        .overlay(RoundedRectangle(cornerRadius: 16).strokeBorder(MovePaint.edge(shown.tone), lineWidth: 1.5))
        .accessibilityIdentifier("\(idPrefix).card")
        .fullScreenCover(isPresented: $showCant) {
            if let day = current.dates.first {
                MoveOverlay {
                    MoveCantQuestionView(card: current, token: nil, sessionTitle: day.title, sessionKind: day.kind,
                                         timeZone: day.timezone, startsAt: day.new.startsAt, endsAt: day.new.endsAt,
                                         reload: { await reload?() },
                                         onDone: { toast in showCant = false; toasts.success(toast); Task { await reload?() } },
                                         onBack: { showCant = false })
                }
                .presentationBackground(.clear)
            }
        }
    }

    private var band: some View {
        let what = MoveCardFormat.what(card: current)
        let colors = MovePaint.band(shown.tone)
        return HStack(spacing: 10) {
            Image(systemName: what == "time" ? "calendar.badge.clock" : "mappin").font(.system(size: 18, weight: .bold))
            Text(shown.band).font(.system(size: 14, weight: .bold))
        }
        .foregroundStyle(colors.ink)
        .padding(.vertical, 9).padding(.horizontal, 14)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(colors.fill, in: UnevenRoundedRectangle(topLeadingRadius: 16, topTrailingRadius: 16))
    }

    private var titleRow: some View {
        let view = MoveCardShown.perspective(card: current, viewerIsCoach: viewerIsCoach, openMine: openMine)
        let style = KindStyle(kindKey(shown.sessionKind))
        return HStack(spacing: 10) {
            Image(systemName: style.icon).font(.system(size: 18, weight: .semibold)).foregroundStyle(KindStyle.typeInkForFill(kindKey(shown.sessionKind)) ?? EP.ink)
            Text(MoveCardShown.chatTitle(card: current, view: view, inClassChat: inClassChat)).font(.system(size: 16, weight: .bold)).epText(.primary)
        }
    }

    private func kindKey(_ kind: String) -> String {
        switch kind {
        case "private": return "lesson"
        case "group": return "group_lesson"
        default: return kind
        }
    }

    private var timeRows: some View {
        guard let day = current.dates.first else { return AnyView(EmptyView()) }
        let stays = current.state == "ended"
        let lessonGone = current.endReason == "declined" && day.state == "cancelled"
        let moves = day.old.startsAt != day.new.startsAt || day.old.endsAt != day.new.endsAt
        let same = MoveCardFormat.sameDay(day.old.startsAt, day.new.startsAt, timeZone: zone)
        return AnyView(HStack(alignment: .top, spacing: 10) {
            Image(systemName: "calendar.badge.clock").font(.system(size: 18)).epText(.primary)
            VStack(alignment: .leading, spacing: 2) {
                if moves, same {
                    Text(MoveCardFormat.atDay(day.old.startsAt, timeZone: zone)).font(.system(size: 14.5)).epText(.primary)
                    if stays {
                        Text(MoveCardFormat.range(day.new.startsAt, day.new.endsAt, timeZone: zone)).font(.system(size: 14.5)).strikethrough(true, color: EP.red).epText(.primary)
                        Text(MoveCardFormat.range(day.old.startsAt, day.old.endsAt, timeZone: zone)).font(.system(size: 14.5, weight: lessonGone ? .regular : .bold)).epText(.primary)
                    } else {
                        Text(MoveCardFormat.range(day.old.startsAt, day.old.endsAt, timeZone: zone)).font(.system(size: 14.5)).strikethrough(true, color: EP.red).epText(.primary)
                        newChip(MoveCardFormat.range(day.new.startsAt, day.new.endsAt, timeZone: zone))
                    }
                } else if moves {
                    if stays {
                        Text(MoveCardFormat.span(day.new.startsAt, day.new.endsAt, timeZone: zone)).font(.system(size: 14.5)).strikethrough(true, color: EP.red).epText(.primary)
                        Text(MoveCardFormat.span(day.old.startsAt, day.old.endsAt, timeZone: zone)).font(.system(size: 14.5, weight: lessonGone ? .regular : .bold)).epText(.primary)
                    } else {
                        Text(MoveCardFormat.span(day.old.startsAt, day.old.endsAt, timeZone: zone)).font(.system(size: 14.5)).strikethrough(true, color: EP.red).epText(.primary)
                        newChip(MoveCardFormat.span(day.new.startsAt, day.new.endsAt, timeZone: zone))
                    }
                } else {
                    Text(MoveCardFormat.span(current.state == "applied" ? day.new.startsAt : day.old.startsAt, current.state == "applied" ? day.new.endsAt : day.old.endsAt, timeZone: zone))
                        .font(.system(size: 14.5)).epText(.primary)
                }
            }
        })
    }

    private var placeRows: some View {
        guard let day = current.dates.first, !((day.old.place ?? "") + (day.new.place ?? "")).isEmpty else { return AnyView(EmptyView()) }
        let stays = current.state == "ended"
        let moves = day.old.place != day.new.place
        return AnyView(HStack(alignment: .top, spacing: 10) {
            Image(systemName: "mappin").font(.system(size: 18)).epText(.primary)
            VStack(alignment: .leading, spacing: 2) {
                if moves {
                    if stays {
                        Text(day.new.place ?? "").font(.system(size: 14.5)).strikethrough(true, color: EP.red).epText(.primary)
                        Text(day.old.place ?? "").font(.system(size: 14.5, weight: .bold)).epText(.primary)
                    } else {
                        Text(day.old.place ?? "").font(.system(size: 14.5)).strikethrough(true, color: EP.red).epText(.primary)
                        newChip(day.new.place ?? "")
                    }
                } else if !(day.old.place ?? "").isEmpty {
                    Text(current.state == "applied" ? day.new.place ?? "" : day.old.place ?? "").font(.system(size: 14.5)).epText(.primary)
                }
            }
        })
    }

    private func newChip(_ text: String) -> some View {
        Text(text).font(.system(size: 14.5, weight: .bold)).epText(.primary)
            .padding(.horizontal, 10).padding(.vertical, 4)
            .background(current.state == "applied" ? MovePaint.chipDone : MovePaint.chipNew, in: RoundedRectangle(cornerRadius: 8))
            .overlay(RoundedRectangle(cornerRadius: 8).strokeBorder(current.state == "applied" ? MovePaint.chipDoneEdge : MovePaint.chipNewEdge, lineWidth: 1))
    }

    @ViewBuilder
    private var reasonRow: some View {
        if let reason = current.reason {
            HStack(spacing: 10) {
                Image(systemName: MoveCardFormat.reasonIcon(key: reason.key)).font(.system(size: 18)).epText(.primary)
                (Text(reason.label).font(.system(size: 14.5, weight: .bold)) + Text(current.note.map { " · \($0)" } ?? "").font(.system(size: 14.5))).epText(.primary)
            }
        }
    }

    @ViewBuilder
    private var answerRow: some View {
        if let answer = shown.answer {
            if let dot = answer.range(of: ". ") {
                CardAnswerBox(first: String(answer[..<dot.lowerBound]), second: String(answer[dot.upperBound...]), tone: shown.answerTone, idPrefix: idPrefix)
            } else {
                CardAnswerBox(first: answer, second: nil, tone: shown.answerTone, idPrefix: idPrefix)
            }
        }
    }

    private var buttonRow: some View {
        HStack(spacing: 8) {
            ForEach(shown.buttons, id: \.id) { button in
                cardButton(button, fills: true)
            }
        }
        .disabled(busy)
    }

    private func cardButton(_ button: MoveCardShown.Button, fills: Bool) -> some View {
        Button { Task { await tap(button.id, coachChoice: shown.coachChoice) } } label: {
            Text(button.label).font(.system(size: 14, weight: .semibold)).lineLimit(1)
                .foregroundStyle(button.style == "primary" ? EP.white : EP.green)
                .padding(.horizontal, fills ? 0 : 16)
                .frame(maxWidth: fills ? .infinity : nil, minHeight: 44)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .background(button.style == "primary" ? MovePaint.mainChat : EP.white, in: RoundedRectangle(cornerRadius: 22))
        .overlay {
            if button.style != "primary" { RoundedRectangle(cornerRadius: 22).strokeBorder(MovePaint.lineBorder, lineWidth: 1) }
        }
        .accessibilityIdentifier("\(idPrefix).\(button.id)")
    }

    @MainActor private func tap(_ id: String, coachChoice: Bool) async {
        guard !busy else { return }
        switch id {
        case "accept":
            busy = true
            defer { busy = false }
            if coachChoice {
                current = await runner.sendCoachAnswer(card: current, choice: "yes")
            } else {
                let pending = current.players.filter { ($0.answer ?? "pending") == "pending" }
                current = await runner.sendAnswers(card: current, answers: pending.map { MoveChoiceInput(playerId: $0.playerId, choice: "yes") })
            }
            await reload?()
        case "decline":
            if coachChoice {
                busy = true
                defer { busy = false }
                current = await runner.sendCoachAnswer(card: current, choice: "no")
                await reload?()
            } else if current.kind == "class" || current.ifDeclined == "cancel" {
                runner.openAnswers(changeId: current.changeId, isProvider: session.account?.isProvider ?? false)
            } else {
                busy = true
                defer { busy = false }
                let pending = current.players.filter { ($0.answer ?? "pending") == "pending" }
                current = await runner.sendAnswers(card: current, answers: pending.map { MoveChoiceInput(playerId: $0.playerId, choice: "no") })
                await reload?()
            }
        case "answer_each":
            runner.openAnswers(changeId: current.changeId, isProvider: session.account?.isProvider ?? false)
        case "review", "view":
            runner.openTarget(card: current, isProvider: session.account?.isProvider ?? false)
        case "ok":
            busy = true
            defer { busy = false }
            let ids = current.players.filter { $0.allowed.contains("ok") || $0.allowed.contains("cant_make_it") }.map(\.playerId)
            current = await runner.sendOk(card: current, playerIds: ids.isEmpty ? current.players.map(\.playerId) : ids)
            await reload?()
        case "cant_make_it":
            guard current.dates.first != nil else {
                busy = true
                defer { busy = false }
                let ids = current.players.filter { $0.allowed.contains("ok") || $0.allowed.contains("cant_make_it") }.map(\.playerId)
                current = await runner.sendCantMakeIt(card: current, playerIds: ids.isEmpty ? current.players.map(\.playerId) : ids)
                await reload?()
                return
            }
            showCant = true
        default:
            break
        }
    }
}

struct TodoMoveRow: View {
    let item: TodoThread.Item
    let otherName: String?
    let reload: (@MainActor () async -> Void)?
    @Environment(SessionStore.self) private var session
    @Environment(Navigator.self) private var navigator

    var body: some View {
        if let change = item.change {
            VStack(alignment: .leading, spacing: 0) {
                Button {
                    navigator.open(AppLink.todoItem(id: item.id), isProvider: session.account?.isProvider ?? false)
                } label: {
                    HStack(alignment: .top, spacing: 12) {
                        dayLeaf(change)
                        VStack(alignment: .leading, spacing: 4) {
                            Text(change.dates.first?.title ?? item.title).font(.system(size: 16, weight: .bold)).epText(.primary)
                            if let names = namesLine(change) { Text(names).font(.system(size: 16)).epText(.primary) }
                            diffLine(change)
                            if ["open", "applied"].contains(change.state), let multi = MoveCardShown.multiDatesLine(card: change, timeZone: zone(change)) {
                                Text(multi).font(.system(size: 13)).epText(.secondary)
                            }
                            dueLine(change)
                            whoLine(change)
                        }
                        .frame(maxWidth: .infinity, alignment: .leading)
                    }
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityIdentifier("todo.row.\(item.id)")
                if !item.isDone {
                    MoveCardButtonsRow(card: change, otherName: otherName ?? namesLine(change), idPrefix: "todo.move.\(item.id)", reload: reload)
                        .padding(.leading, 60).padding(.top, 8)
                } else {
                    Text(doneLine).font(.system(size: 13)).epText(.secondary).padding(.top, 4)
                        .accessibilityIdentifier("todo.outcome.\(item.id)")
                }
            }
            .accessibilityElement(children: .contain)
        }
    }

    private func zone(_ change: MoveCard) -> TimeZone {
        MoveCardShown.zone(card: change, fallback: TimeZone(identifier: defaultTimeZone) ?? .current)
    }

    private var doneLine: String {
        let outcome = item.outcome ?? ""
        if let done = item.completedAt, let change = item.change {
            return "\(outcome) · \(MoveCardFormat.clock(done, timeZone: zone(change)))"
        }
        return outcome
    }

    private func namesLine(_ change: MoveCard) -> String? {
        let names = (item.people?.map(\.name) ?? change.players.map(\.name)).map { MoveCardFormat.first($0) }.filter { $0 != "They" }
        guard !names.isEmpty else { return nil }
        return "for \(MoveCardShown.andList(names))"
    }

    private func dayLeaf(_ change: MoveCard) -> some View {
        let days = item.days ?? []
        return TodoDayLeaf(days: item.days, sessionKind: item.sessionKind ?? change.dates.first?.kind, fallback: change.dates.first?.new.startsAt,
                    yellow: days.contains { $0.changed } || MoveCardFormat.dayChanged(card: change, timeZone: zone(change)),
                    timeZone: zone(change), idSuffix: item.id, firstOnly: true)
    }

    private func diffLine(_ change: MoveCard) -> some View {
        guard let day = change.dates.first else { return AnyView(EmptyView()) }
        let stays = change.state == "ended"
        let timeMoves = day.old.startsAt != day.new.startsAt || day.old.endsAt != day.new.endsAt
        let same = MoveCardFormat.sameDay(day.old.startsAt, day.new.startsAt, timeZone: zone(change))
        return AnyView(VStack(alignment: .leading, spacing: 6) {
            HStack(spacing: 6) {
            if timeMoves, same {
                if stays {
                    Text(MoveCardFormat.range(day.new.startsAt, day.new.endsAt, timeZone: zone(change))).font(.system(size: 14)).strikethrough(true, color: EP.red).epText(.primary)
                    Text(MoveCardFormat.range(day.old.startsAt, day.old.endsAt, timeZone: zone(change))).font(.system(size: 14, weight: .bold)).epText(.primary)
                } else {
                    Text(MoveCardFormat.range(day.old.startsAt, day.old.endsAt, timeZone: zone(change))).font(.system(size: 14)).strikethrough(true, color: EP.red).epText(.primary)
                    Text(MoveCardFormat.range(day.new.startsAt, day.new.endsAt, timeZone: zone(change))).font(.system(size: 14, weight: .bold)).epText(.primary)
                        .padding(.horizontal, 8).padding(.vertical, 2)
                        .background(change.state == "applied" ? MovePaint.chipDone : MovePaint.chipNew, in: RoundedRectangle(cornerRadius: 8))
                        .overlay(RoundedRectangle(cornerRadius: 8).strokeBorder(change.state == "applied" ? MovePaint.chipDoneEdge : MovePaint.chipNewEdge, lineWidth: 1))
                }
            } else if timeMoves {
                if stays {
                    Text(MoveCardFormat.atDay(day.new.startsAt, timeZone: zone(change))).font(.system(size: 14)).strikethrough(true, color: EP.red).epText(.primary)
                    Text(MoveCardFormat.atDay(day.old.startsAt, timeZone: zone(change))).font(.system(size: 14, weight: .bold)).epText(.primary)
                    Text(MoveCardFormat.range(day.old.startsAt, day.old.endsAt, timeZone: zone(change))).font(.system(size: 14)).epText(.primary)
                } else {
                    Text(MoveCardFormat.atDay(day.old.startsAt, timeZone: zone(change))).font(.system(size: 14)).strikethrough(true, color: EP.red).epText(.primary)
                    Text(MoveCardFormat.atDay(day.new.startsAt, timeZone: zone(change))).font(.system(size: 14, weight: .bold)).epText(.primary)
                        .padding(.horizontal, 8).padding(.vertical, 2)
                        .background(change.state == "applied" ? MovePaint.chipDone : MovePaint.chipNew, in: RoundedRectangle(cornerRadius: 8))
                        .overlay(RoundedRectangle(cornerRadius: 8).strokeBorder(change.state == "applied" ? MovePaint.chipDoneEdge : MovePaint.chipNewEdge, lineWidth: 1))
                    Text(MoveCardFormat.range(day.new.startsAt, day.new.endsAt, timeZone: zone(change))).font(.system(size: 14)).epText(.primary)
                }
            } else {
                Text(MoveCardFormat.span(day.new.startsAt, day.new.endsAt, timeZone: zone(change))).font(.system(size: 14)).epText(.primary)
            }
            }
            if day.changesPlace, let oldPlace = day.oldPlace ?? day.old.place, let newPlace = day.newPlace ?? day.new.place {
                HStack(spacing: 6) {
                    Text(oldPlace).font(.system(size: 14)).strikethrough(true, color: EP.red).epText(.primary)
                    Text(newPlace).font(.system(size: 14, weight: .bold)).epText(.primary)
                        .padding(.horizontal, 8).padding(.vertical, 2)
                        .background(MovePaint.chipNew, in: RoundedRectangle(cornerRadius: 8))
                        .overlay(RoundedRectangle(cornerRadius: 8).strokeBorder(MovePaint.chipNewEdge, lineWidth: 1))
                }
            }
        })
    }

    private func dueLine(_ change: MoveCard) -> some View {
        let zone = zone(change)
        return Group {
            if let dueAt = item.dueAt, !item.isDone {
                if item.isDueSoon {
                    HStack(spacing: 4) {
                        Image(systemName: "clock").font(.system(size: 12, weight: .semibold))
                        Text(MoveCardFormat.dueLabel(dueAt: dueAt, now: Business.now(), timeZone: zone)).font(.system(size: 12, weight: .semibold))
                    }
                    .foregroundStyle(MovePaint.dueInk)
                    .padding(.horizontal, 8).padding(.vertical, 3)
                    .background(MovePaint.dueFill, in: Capsule())
                    .accessibilityIdentifier("todo.due.\(item.id)")
                } else if item.kind != "move_request" {
                    HStack(spacing: 4) {
                        Image(systemName: "clock").font(.system(size: 12, weight: .semibold))
                        Text(MoveCardFormat.dueLabel(dueAt: dueAt, now: Business.now(), timeZone: zone)).font(.system(size: 12, weight: .semibold))
                    }
                    .foregroundStyle(MovePaint.dueCalmInk)
                    .padding(.horizontal, 8).padding(.vertical, 3)
                    .background(MovePaint.dueCalmFill, in: Capsule())
                    .accessibilityIdentifier("todo.due.\(item.id)")
                }
            }
        }
    }

    private func whoLine(_ change: MoveCard) -> some View {
        let shown = MoveCardShown.shown(card: change, otherName: nil, inClassChat: false, viewerIsCoach: CardSide.moveViewerIsCoach(card: change, readerUserId: session.account?.userId, fallbackIsProvider: session.account?.isProvider ?? false), openMine: false, now: Business.now(), fallbackZone: TimeZone(identifier: defaultTimeZone) ?? .current)
        let asker = change.askedByName
        let reasonKey = item.reason?.key ?? change.reason?.key
        let reasonLabel = item.reason?.label ?? change.reason?.label
        var first = Text("")
        if !asker.isEmpty {
            first = first + Text("\(MoveCardFormat.first(asker)) ")
        }
        if let reasonLabel {
            first = first + Text("\(Image(systemName: MoveCardFormat.reasonIcon(key: reasonKey))) ") + Text(reasonLabel)
        }
        if let note = item.note ?? change.note, !note.isEmpty {
            first = first + Text(" · \(note)")
        }
        return VStack(alignment: .leading, spacing: 2) {
            HStack(alignment: .top, spacing: 6) {
                if !asker.isEmpty {
                    Avatar(name: asker, photoUrl: nil, size: 20)
                }
                first
                    .font(.system(size: 14)).epText(.secondary)
                    .frame(maxWidth: .infinity, alignment: .leading)
            }
            if let terms = item.moveTerms(shown.termsTail) {
                Text(terms).font(.system(size: 14)).epText(.secondary)
                    .fixedSize(horizontal: false, vertical: true)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .accessibilityIdentifier("todo.terms.\(item.id)")
            }
        }
    }
}

struct MoveCardButtonsRow: View {
    let card: MoveCard
    let otherName: String?
    let idPrefix: String
    let reload: (@MainActor () async -> Void)?
    @Environment(SessionStore.self) private var session
    @Environment(Toasts.self) private var toasts
    @Environment(Navigator.self) private var navigator
    @State private var current: MoveCard
    @State private var busy = false
    @State private var showCant = false

    init(card: MoveCard, otherName: String?, idPrefix: String, reload: (@MainActor () async -> Void)? = nil) {
        self.card = card
        self.otherName = otherName
        self.idPrefix = idPrefix
        self.reload = reload
        _current = State(initialValue: card)
    }

    var body: some View {
        let shown = MoveCardShown.shown(card: current, otherName: otherName, inClassChat: false, viewerIsCoach: CardSide.moveViewerIsCoach(card: current, readerUserId: session.account?.userId, fallbackIsProvider: session.account?.isProvider ?? false), openMine: false, now: Business.now(), fallbackZone: TimeZone(identifier: defaultTimeZone) ?? .current)
        HStack(spacing: 8) {
            ForEach(shown.buttons, id: \.id) { button in
                if button.id == "decline" || button.id == "cant_make_it" {
                    Button { Task { await tap(button.id, coachChoice: shown.coachChoice) } } label: {
                        Text(button.label).font(.subheadline.weight(.semibold)).foregroundStyle(EP.red)
                            .frame(minHeight: 44)
                            .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .accessibilityIdentifier("\(idPrefix).\(button.id)")
                } else {
                    Button { Task { await tap(button.id, coachChoice: shown.coachChoice) } } label: {
                        Text(button.label).font(.subheadline.weight(.semibold)).foregroundStyle(button.style == "primary" ? EP.white : EP.green)
                            .padding(.horizontal, 14)
                            .frame(minHeight: 36)
                            .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .frame(minHeight: 44)
                    .background(button.style == "primary" ? EP.green : EP.white, in: RoundedRectangle(cornerRadius: 10))
                    .overlay {
                        if button.style != "primary" { RoundedRectangle(cornerRadius: 10).strokeBorder(MovePaint.lineBorder, lineWidth: 1) }
                    }
                    .accessibilityIdentifier("\(idPrefix).\(button.id)")
                }
            }
        }
        .disabled(busy)
        .fullScreenCover(isPresented: $showCant) {
            if let day = current.dates.first {
                MoveOverlay {
                    MoveCantQuestionView(card: current, token: nil, sessionTitle: day.title, sessionKind: day.kind,
                                         timeZone: day.timezone, startsAt: day.new.startsAt, endsAt: day.new.endsAt,
                                         reload: { await reload?() },
                                         onDone: { toast in showCant = false; toasts.success(toast); Task { await reload?() } },
                                         onBack: { showCant = false })
                }
                .presentationBackground(.clear)
            }
        }
    }

    @MainActor private func tap(_ id: String, coachChoice: Bool) async {
        guard !busy else { return }
        let runner = MoveRunner(session: session, toasts: toasts, navigator: navigator)
        let provider = session.account?.isProvider ?? false
        switch id {
        case "accept":
            busy = true
            defer { busy = false }
            if coachChoice {
                current = await runner.sendCoachAnswer(card: current, choice: "yes")
            } else {
                let pending = current.players.filter { ($0.answer ?? "pending") == "pending" }
                current = await runner.sendAnswers(card: current, answers: pending.map { MoveChoiceInput(playerId: $0.playerId, choice: "yes") })
            }
            await reload?()
        case "decline":
            if coachChoice {
                busy = true
                defer { busy = false }
                current = await runner.sendCoachAnswer(card: current, choice: "no")
                await reload?()
            } else if current.kind == "class" || current.ifDeclined == "cancel" {
                runner.openAnswers(changeId: current.changeId, isProvider: provider)
            } else {
                busy = true
                defer { busy = false }
                let pending = current.players.filter { ($0.answer ?? "pending") == "pending" }
                current = await runner.sendAnswers(card: current, answers: pending.map { MoveChoiceInput(playerId: $0.playerId, choice: "no") })
                await reload?()
            }
        case "answer_each":
            runner.openAnswers(changeId: current.changeId, isProvider: provider)
        case "review", "view":
            runner.openTarget(card: current, isProvider: provider)
        case "ok":
            busy = true
            defer { busy = false }
            let ids = current.players.filter { $0.allowed.contains("ok") || $0.allowed.contains("cant_make_it") }.map(\.playerId)
            current = await runner.sendOk(card: current, playerIds: ids.isEmpty ? current.players.map(\.playerId) : ids)
            await reload?()
        case "cant_make_it":
            guard current.dates.first != nil else {
                busy = true
                defer { busy = false }
                let ids = current.players.filter { $0.allowed.contains("ok") || $0.allowed.contains("cant_make_it") }.map(\.playerId)
                current = await runner.sendCantMakeIt(card: current, playerIds: ids.isEmpty ? current.players.map(\.playerId) : ids)
                await reload?()
                return
            }
            showCant = true
        default:
            break
        }
    }
}

