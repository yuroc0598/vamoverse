import SwiftUI
import VamoKit

struct MoveBoxButton: View {
    enum Style { case red, green }
    let title: String
    let style: Style
    let disabled: Bool
    let action: () -> Void

    init(title: String, style: Style, disabled: Bool = false, action: @escaping () -> Void) {
        self.title = title
        self.style = style
        self.disabled = disabled
        self.action = action
    }

    var body: some View {
        Button { action() } label: {
            Text(title)
                .font(.subheadline.weight(.semibold))
                .foregroundStyle(style == .red ? SagePaint.destructive : Color(hex: 0x4F7463))
                .frame(maxWidth: .infinity, minHeight: 48)
        }
        .buttonStyle(.plain)
        .background(Color.white, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).strokeBorder(Color(hex: 0xE4E8E6), lineWidth: 1))
        .disabled(disabled)
        .opacity(disabled ? 0.5 : 1)
    }
}

struct MoveQuestionBox<Content: View>: View {
    let title: String
    let titleId: String
    let content: Content

    init(title: String, titleId: String, @ViewBuilder content: () -> Content) {
        self.title = title
        self.titleId = titleId
        self.content = content()
    }

    var body: some View {
        VStack(spacing: 0) {
            Text(title)
                .font(.title3.bold())
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(.horizontal, 16)
                .padding(.vertical, 12)
                .background(EP.headerMint)
                .clipShape(UnevenRoundedRectangle(topLeadingRadius: 16, topTrailingRadius: 16))
                .accessibilityIdentifier(titleId)
            ViewThatFits(in: .vertical) {
                contentBox
                ScrollView {
                    contentBox
                }
            }
        }
        .background(Color.white, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
    }

    private var contentBox: some View {
        VStack(alignment: .leading, spacing: 12) {
            content
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.horizontal, 16)
        .padding(.vertical, 12)
    }
}

struct MoveOverlay<Content: View>: View {
    let content: Content

    init(@ViewBuilder content: () -> Content) {
        self.content = content()
    }

    var body: some View {
        GeometryReader { geo in
            ZStack {
                Color.black.opacity(0.4).ignoresSafeArea()
                content
                    .padding(.horizontal, 24)
                    .frame(maxHeight: geo.size.height * 0.88)
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
        }
    }
}

struct MoveReasonField: View {
    let reasons: [(key: String, label: String)]
    @Binding var selection: String?
    @Binding var note: String
    let coachFirst: String
    let missingReason: Bool
    var showsSees = true
    @State private var expanded = false

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(MoveCancelCopy.reason)
                .font(.subheadline.weight(.medium))
                .accessibilityIdentifier("moveCancel.reasonTitle")
            Button {
                withAnimation { expanded.toggle() }
            } label: {
                HStack(spacing: 8) {
                    if let key = selection, let label = MoveReasonList.label(key: key) {
                        Image(systemName: MoveReasonIcon.symbol(key: key))
                            .foregroundStyle(SagePaint.secondaryText)
                            .accessibilityHidden(true)
                        Text(label)
                            .font(.subheadline)
                            .foregroundStyle(Color.primary)
                    } else {
                        Text("Choose a reason")
                            .font(.subheadline)
                            .foregroundStyle(SagePaint.secondaryText)
                    }
                    Spacer(minLength: 8)
                    Image(systemName: "chevron.down")
                        .foregroundStyle(SagePaint.secondaryText)
                        .accessibilityHidden(true)
                }
                .padding(.horizontal, 12)
                .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .background(Color.white, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: 10, style: .continuous).strokeBorder(Color(hex: 0xE4E8E6), lineWidth: 1))
            .accessibilityIdentifier("moveCancel.reasonField")
            if expanded {
                VStack(alignment: .leading, spacing: 0) {
                    ForEach(reasons, id: \.key) { reason in
                        Button {
                            selection = reason.key
                            expanded = false
                        } label: {
                            HStack(spacing: 8) {
                                Image(systemName: MoveReasonIcon.symbol(key: reason.key))
                                    .foregroundStyle(SagePaint.secondaryText)
                                    .accessibilityHidden(true)
                                Text(reason.label)
                                    .font(.subheadline)
                                    .foregroundStyle(Color.primary)
                                Spacer(minLength: 8)
                                if selection == reason.key {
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
                        .accessibilityIdentifier("moveCancel.reason.\(reason.key)")
                    }
                }
                .padding(.horizontal, 12)
                .background(Color.white, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
                .overlay(RoundedRectangle(cornerRadius: 10, style: .continuous).strokeBorder(Color(hex: 0xE4E8E6), lineWidth: 1))
            }
            if missingReason && selection == nil {
                Text(MoveCancelCopy.chooseReason)
                    .font(.subheadline.weight(.medium))
                    .foregroundStyle(SagePaint.destructive)
                    .accessibilityIdentifier("moveCancel.chooseReason")
            }
            if selection != nil {
                TextField(MoveCancelCopy.notePrompt, text: $note)
                    .textFieldStyle(.roundedBorder)
                    .onChange(of: note) { _, fresh in
                        if fresh.count > 120 { note = String(fresh.prefix(120)) }
                    }
                    .accessibilityIdentifier("moveCancel.note")
            }
            if showsSees {
                Text(MoveCancelCopy.seesThis(coachFirst: coachFirst))
                    .font(.caption)
                    .foregroundStyle(SagePaint.secondaryText)
                    .accessibilityIdentifier("moveCancel.seesThis")
            }
        }
    }
}

struct MoveCancelLines: View {
    let lines: [MoveCancelLine]

    var body: some View {
        VStack(spacing: 0) {
            ForEach(Array(lines.enumerated()), id: \.offset) { _, line in
                HStack(spacing: 8) {
                    Text(line.label)
                        .font(.subheadline)
                        .foregroundStyle(SagePaint.secondaryText)
                    Spacer(minLength: 8)
                    Text(line.value)
                        .font(.subheadline)
                        .multilineTextAlignment(.trailing)
                }
                .padding(.vertical, 8)
                Divider().overlay(Color(hex: 0xE4E8E6))
            }
        }
        .accessibilityIdentifier("moveCancel.lines")
    }
}

struct MoveWhatChangedBox: View {
    let text: String

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            Text("What changed")
                .font(.subheadline.weight(.bold))
            Text(text)
                .font(.subheadline)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(12)
        .background(Color(hex: 0xFFF0CC), in: RoundedRectangle(cornerRadius: 10))
        .foregroundStyle(Color(hex: 0x3D2800))
        .accessibilityIdentifier("moveCancel.whatChanged")
    }
}

struct MoveCancelWhoBox: View {
    let sessionTitle: String
    let whatWhen: String?
    let rows: [(id: String, line: String, name: String)]
    let canPickAll: Bool
    let onPick: ([String]) -> Void
    let onBack: () -> Void

    var body: some View {
        MoveQuestionBox(title: MoveCancelCopy.whoIsntComing, titleId: "moveCancel.whoTitle") {
            if let whatWhen {
                Text(whatWhen)
                    .font(.subheadline)
                    .accessibilityIdentifier("moveCancel.whatWhen")
            }
            ForEach(rows, id: \.id) { row in
                Text(row.line)
                    .font(.subheadline)
                    .accessibilityIdentifier("moveCancel.childLine.\(row.id)")
            }
            ForEach(rows, id: \.id) { row in
                MoveBoxButton(title: row.name, style: .green) { onPick([row.id]) }
                    .accessibilityIdentifier("moveCancel.who.\(row.id)")
            }
            if canPickAll, rows.count == 2 {
                MoveBoxButton(title: MoveCancelCopy.both, style: .green) { onPick(rows.map(\.id)) }
                    .accessibilityIdentifier("moveCancel.who.both")
            } else if canPickAll, rows.count > 2 {
                MoveBoxButton(title: "All", style: .green) { onPick(rows.map(\.id)) }
                    .accessibilityIdentifier("moveCancel.who.both")
            }
            MoveBoxButton(title: MoveCancelCopy.back, style: .green) { onBack() }
                .accessibilityIdentifier("moveCancel.who.back")
        }
    }
}

struct MoveCancelQuestionView: View {
    let quote: CancelQuote
    let sessionKind: String
    let sessionTitle: String
    let timeZone: String
    let startsAt: Date
    let endsAt: Date
    let coachFirst: String
    let hasOpenMoveRequest: Bool
    let cancelAll: BookingDetail.CancelAll?
    let accountPlayerId: String?
    let payMethod: String?
    let onMessage: (() -> Void)?
    let ask: (([String]) async throws(APIError) -> CancelQuote)?
    let send: (MoveCancelSendRequest) async throws(APIError) -> BookingCancelled
    let reload: @MainActor () async -> Void
    let onDone: (String) -> Void
    let onBack: () -> Void
    @Environment(SessionStore.self) private var session
    @Environment(Toasts.self) private var toasts
    @State private var live: CancelQuote
    @State private var one: CancelQuote?
    @State private var picked: [String]?
    @State private var reasonKey: String?
    @State private var note = ""
    @State private var missingReason = false
    @State private var whatChanged: String?
    @State private var busy = false
    @State private var asking = false
    @State private var series = false

    init(quote: CancelQuote, sessionKind: String, sessionTitle: String, timeZone: String, startsAt: Date, endsAt: Date, coachFirst: String, hasOpenMoveRequest: Bool = false, cancelAll: BookingDetail.CancelAll? = nil, accountPlayerId: String? = nil, payMethod: String? = nil, onMessage: (() -> Void)? = nil, ask: (([String]) async throws(APIError) -> CancelQuote)? = nil, send: @escaping (MoveCancelSendRequest) async throws(APIError) -> BookingCancelled, reload: @escaping @MainActor () async -> Void, onDone: @escaping (String) -> Void, onBack: @escaping () -> Void) {
        self.quote = quote
        self.sessionKind = sessionKind
        self.sessionTitle = sessionTitle
        self.timeZone = timeZone
        self.startsAt = startsAt
        self.endsAt = endsAt
        self.coachFirst = coachFirst
        self.hasOpenMoveRequest = hasOpenMoveRequest
        self.cancelAll = cancelAll
        self.accountPlayerId = accountPlayerId
        self.payMethod = payMethod
        self.onMessage = onMessage
        self.ask = ask
        self.send = send
        self.reload = reload
        self.onDone = onDone
        self.onBack = onBack
        _live = State(initialValue: quote)
    }

    private var kind: String { MoveCancelTable.dateKind(sessionKind: sessionKind) }

    private var kindNoun: String {
        switch kind {
        case "camp": "camp day"
        case "tournament": "tournament"
        case "hitting": "session"
        case "group": "class"
        default: "lesson"
        }
    }
    private var ids: [String] { picked ?? live.players.map(\.playerId) }
    private var players: [CancelQuotePlayer] { (one ?? live).players.filter { ids.contains($0.playerId) } }
    private var money: CancelMoney? {
        if ids.count > 1, let together = live.together { return together }
        return players.first?.money
    }
    private var scope: MoveCancelScope {
        MoveCancelScope(kind: kind, coachFirst: coachFirst, timeZone: timeZone,
                        playerName: players.first.map { MoveCopy.firstName($0.name) },
                        playerNames: players.map { MoveCopy.firstName($0.name) },
                        isSelf: players.count == 1 && players.first?.playerId == accountPlayerId,
                        payMethod: payMethod,
                        dayStartsAt: startsAt, dayEndsAt: endsAt,
                        sessionTitle: sessionTitle, count: ids.count, isTogether: ids.count > 1)
    }

    var body: some View {
        if series {
            MoveQuestionBox(title: cancelAll?.label ?? "", titleId: "moveCancel.seriesTitle") {
                Text(cancelAll?.confirm ?? "")
                    .font(.subheadline)
                    .accessibilityIdentifier("moveCancel.seriesConfirm")
                if let whatChanged { MoveWhatChangedBox(text: whatChanged) }
                MoveReasonField(reasons: MoveReasonList.ordered, selection: $reasonKey, note: $note, coachFirst: coachFirst, missingReason: missingReason)
                MoveBoxButton(title: busy ? "Sending…" : (cancelAll?.label ?? ""), style: .red, disabled: busy) { Task { await cancel(ids: [], allInSeries: true) } }
                    .accessibilityIdentifier("moveCancel.seriesGo")
                MoveBoxButton(title: MoveCancelCopy.back, style: .green, disabled: busy) { series = false }
                    .accessibilityIdentifier("moveCancel.seriesBack")
            }
        } else if picked == nil && live.players.count > 1 {
            MoveCancelWhoBox(sessionTitle: sessionTitle, whatWhen: MoveCancelTable.whatWhen(scope: scope),
                             rows: live.players.map { ($0.playerId, MoveCancelTable.childLine(name: MoveCopy.firstName($0.name), money: $0.money, timeZone: timeZone, kind: kind, now: scope.now), MoveCopy.firstName($0.name)) },
                             canPickAll: live.together != nil,
                             onPick: { choose($0) },
                             onBack: onBack)
        } else {
            questionBox
        }
    }

    private var questionBox: some View {
        let table = money.map { MoveCancelTable.question(money: $0, scope: scope) }
        if let money, money.started, kind != "camp", kind != "tournament" {
            return AnyView(MoveQuestionBox(title: "", titleId: "moveCancel.startedTitle") {
                Text(MoveCancelCopy.startedMeanwhile(coachFirst: coachFirst))
                    .font(.subheadline)
                    .accessibilityIdentifier("moveCancel.started")
                if onMessage != nil {
                    MoveBoxButton(title: "Message \(coachFirst)", style: .green, disabled: busy) { onMessage?() }
                        .accessibilityIdentifier("moveCancel.messageCoach")
                }
                MoveBoxButton(title: MoveCancelCopy.back, style: .green, disabled: busy) { onBack() }
                    .accessibilityIdentifier("moveCancel.back")
            })
        }
        return AnyView(MoveQuestionBox(title: MoveCancelTable.title(scope: scope), titleId: "moveCancel.title") {
            if let whatWhen = MoveCancelTable.whatWhen(scope: scope) {
                Text(whatWhen)
                    .font(.subheadline)
                    .accessibilityIdentifier("moveCancel.whatWhen")
            }
            if ids.count > 1 {
                ForEach(players, id: \.playerId) { player in
                    Text(MoveCancelTable.childLine(name: MoveCopy.firstName(player.name), money: player.money, timeZone: timeZone, kind: kind, now: scope.now))
                        .font(.subheadline)
                        .accessibilityIdentifier("moveCancel.childLine.\(player.playerId)")
                }
            }
            if let changed = whatChanged {
                MoveWhatChangedBox(text: changed)
            }
            if let rule = table?.rule, !rule.isEmpty {
                Text(rule)
                    .font(.subheadline)
                    .accessibilityIdentifier("moveCancel.rule")
            }
            if let sentence = table?.sentence {
                Text(sentence)
                    .font(.subheadline)
                    .accessibilityIdentifier("moveCancel.terms")
            }
            if let lines = table?.lines, !lines.isEmpty {
                MoveCancelLines(lines: lines)
            }
            if hasOpenMoveRequest {
                Text("Your request ends too.")
                    .font(.subheadline)
                    .accessibilityIdentifier("moveCancel.requestEnds")
            }
            MoveReasonField(reasons: MoveReasonList.ordered, selection: $reasonKey, note: $note, coachFirst: coachFirst, missingReason: missingReason)
            MoveBoxButton(title: busy && !asking ? "Sending…" : (table?.button ?? ""), style: .red, disabled: busy) { Task { await cancel(ids: ids) } }
                .accessibilityIdentifier("moveCancel.confirm")
            MoveBoxButton(title: MoveCancelCopy.back, style: .green, disabled: busy) {
                if live.players.count > 1 && !series { picked = nil; one = nil; whatChanged = nil } else { onBack() }
            }
            .accessibilityIdentifier("moveCancel.back")
            if cancelAll != nil {
                MoveBoxButton(title: cancelAll?.label ?? "", style: .green, disabled: busy) { series = true }
                    .accessibilityIdentifier("moveCancel.series")
            }
        })
    }

    private func choose(_ ids: [String]) {
        picked = ids
        one = nil
        guard ids.count < live.players.count, let ask else { return }
        busy = true
        asking = true
        Task {
            let fresh = await perform(session, toasts, refresh: false, { () async throws(APIError) in try await ask(ids) })
            busy = false
            asking = false
            guard picked == ids else { return }
            if let fresh { one = fresh } else { picked = nil }
        }
    }

    private func cancel(ids: [String], allInSeries: Bool = false) async {
        guard let reasonKey else {
            missingReason = true
            return
        }
        busy = true
        defer { busy = false }
        let request = MoveCancelSendRequest(playerIds: allInSeries ? nil : ids, allInSeries: allInSeries, version: allInSeries ? quote.version : (one ?? live).version, reasonKey: reasonKey, note: note.isEmpty ? nil : note)
        do throws(APIError) {
            let result = try await send(request)
            session.dataChanged()
            let toast = result.message ?? fallbackToast(ids: ids, allInSeries: allInSeries)
            await reload()
            onDone(toast)
        } catch {
            if MoveConflict.isConflict(error), let fresh: CancelQuote = MoveConflict.value(from: error, key: "cancelQuote") {
                let oldMoney = ids.count > 1 ? live.together : (one ?? live).players.first(where: { ids.contains($0.playerId) })?.money
                let freshMoney = ids.count > 1 ? fresh.together : fresh.players.first(where: { ids.contains($0.playerId) })?.money
                let still = picked?.allSatisfy { id in fresh.players.contains { $0.playerId == id } } ?? true
                if one != nil && still { one = fresh } else { live = fresh; one = nil }
                await reload()
                if !still { picked = nil }
                if let oldMoney, let freshMoney {
                    whatChanged = MoveWhatChanged.line(old: oldMoney, fresh: freshMoney, kind: kind, timeZone: timeZone)
                } else {
                    whatChanged = MoveWhatChanged.generic
                }
            } else if MoveConflict.isConflict(error) {
                await reload()
                if error.reason == "booking_cancelled" {
                    onDone(MoveCancelCopy.alreadyCancelled(noun: kindNoun))
                } else if error.reason == "session_started" {
                    onDone(MoveCancelCopy.startedMeanwhile(coachFirst: coachFirst))
                } else {
                    onDone(MoveWhatChanged.generic)
                }
            } else {
                session.handle(error)
                toasts.error(error)
            }
        }
    }

    private func fallbackToast(ids: [String], allInSeries: Bool) -> String {
        if allInSeries { return MoveCancelCopy.spotsCancelled(names: [], coachFirst: coachFirst) }
        if kind == "camp" {
            let remaining = ids.count > 1 ? live.together?.remainingBillCents : (one ?? live).players.first(where: { ids.contains($0.playerId) })?.money.remainingBillCents
            if let remaining, remaining > 0 {
                return "Cancelled. \(VamoFormat.money(remaining)) is left to pay. \(coachFirst) is told."
            }
        }
        let names = live.players.filter { ids.contains($0.playerId) }.map { MoveCopy.firstName($0.name) }
        if names.count > 1 { return MoveCancelCopy.spotsCancelled(names: names, coachFirst: coachFirst) }
        let others = live.players.filter { !ids.contains($0.playerId) }.map { MoveCopy.firstName($0.name) }
        let noun: String
        switch kind {
        case "camp", "tournament": noun = "day"
        case "lesson", "hitting": noun = kind == "lesson" ? "lesson" : "session"
        default: noun = "spot"
        }
        return MoveCancelCopy.spotCancelled(name: names.first ?? "", others: others, coachFirst: coachFirst, noun: noun)
    }
}

struct MoveCantQuestionView: View {
    let card: MoveCard
    let token: String?
    let sessionTitle: String
    let sessionKind: String
    let timeZone: String
    let startsAt: Date
    let endsAt: Date
    let reload: @MainActor () async -> Void
    let onDone: (String) -> Void
    let onBack: () -> Void
    @Environment(SessionStore.self) private var session
    @Environment(Toasts.self) private var toasts
    @State private var live: MoveCard
    @State private var picked: [String]?
    @State private var reasonKey: String?
    @State private var note = ""
    @State private var whatChanged: String?
    @State private var busy = false

    init(card: MoveCard, token: String? = nil, sessionTitle: String, sessionKind: String, timeZone: String, startsAt: Date, endsAt: Date, reload: @escaping @MainActor () async -> Void, onDone: @escaping (String) -> Void, onBack: @escaping () -> Void) {
        self.card = card
        self.token = token
        self.sessionTitle = sessionTitle
        self.sessionKind = sessionKind
        self.timeZone = timeZone
        self.startsAt = startsAt
        self.endsAt = endsAt
        self.reload = reload
        self.onDone = onDone
        self.onBack = onBack
        _live = State(initialValue: card)
    }

    private var coachFirst: String { MoveCopy.firstName(live.askedByName) }
    private var told: [MovePlayer] { live.players.filter { $0.answer == "told" } }
    private var date: MoveDate? { live.dates.first }
    private var kind: String { MoveCancelTable.dateKind(sessionKind: sessionKind) }

    var body: some View {
        let ids = picked ?? told.map(\.playerId)
        Group {
        if picked == nil && told.count > 1 {
            MoveCancelWhoBox(sessionTitle: sessionTitle, whatWhen: whatWhen,
                             rows: told.map { ($0.playerId, MoveCopy.firstName($0.name), MoveCopy.firstName($0.name)) },
                             canPickAll: true,
                             onPick: {
                                 picked = $0
                                 reasonKey = nil
                             },
                             onBack: onBack)
        } else {
            questionBox(ids: ids)
        }
        }
        .toastLayer(toasts)
    }

    private var whatWhen: String? {
        guard let date else { return nil }
        let range = MoveWhen.dayRange(start: date.new.startsAt, end: date.new.endsAt, timeZone: date.timezone)
        switch kind {
        case "group", "camp": return "\(sessionTitle) · \(range)"
        default: return range
        }
    }

    private func questionBox(ids: [String]) -> some View {
        let names = told.filter { ids.contains($0.playerId) }.map { MoveCopy.firstName($0.name) }
        let title: String = {
            if ids.count > 1 { return "Cancel \(ids.count) spots in \(sessionTitle)?" }
            return MoveCancelCopy.cancelSpotTitle(name: names.first ?? "", sessionTitle: sessionTitle)
        }()
        let back: String = {
            guard let date, let id = ids.first, let booking = live.booking(playerId: id, in: date) else { return "" }
            return MoveMoneyText.text(back: booking.back, coachFirst: coachFirst, done: false)
        }()
        let prefill: (key: String, label: String) = {
            guard let date else { return MoveReasonList.newTimeDoesntWork }
            return MoveReasonList.prefill(changesTime: date.changesTime, changesPlace: date.changesPlace)
        }()
        var reasons = [(prefill.key, prefill.label)]
        reasons += MoveReasonList.ordered.filter { $0.key != prefill.key }
        return MoveQuestionBox(title: title, titleId: "moveCant.title") {
            if let whatWhen {
                Text(whatWhen)
                    .font(.subheadline)
                    .accessibilityIdentifier("moveCant.whatWhen")
            }
            if let changed = whatChanged {
                MoveWhatChangedBox(text: changed)
            }
            Text(MoveCancelCopy.movedTerms(coachFirst: coachFirst, back: back))
                .font(.subheadline)
                .accessibilityIdentifier("moveCant.terms")
            MoveReasonField(reasons: reasons, selection: Binding { reasonKey ?? prefill.key } set: { reasonKey = $0 }, note: $note, coachFirst: coachFirst, missingReason: false)
            MoveBoxButton(title: busy ? "Sending…" : (ids.count > 1 ? MoveCancelCopy.cancelSpots : MoveCancelCopy.cancelSpot), style: .red, disabled: busy) {
                Task { await cant(ids: ids, reason: reasonKey ?? prefill.key) }
            }
            .accessibilityIdentifier("moveCant.confirm")
            MoveBoxButton(title: MoveCancelCopy.back, style: .green, disabled: busy) {
                if told.count > 1 { picked = nil } else { onBack() }
            }
            .accessibilityIdentifier("moveCant.back")
        }
    }

    private func cant(ids: [String], reason: String) async {
        busy = true
        defer { busy = false }
        do throws(APIError) {
            let result: MoveStatusResult = try await session.api.run(.cantMakeItMoveRequest,
                MoveCantMakeItInput(changeId: live.changeId, token: token, version: live.version, playerIds: ids, reasonKey: reason, note: note.isEmpty ? nil : note),
                idempotencyKey: UUID().uuidString.lowercased())
            session.dataChanged()
            _ = result
            await reload()
            onDone(MoveCopy.cancelledTold(coachFirst: coachFirst))
        } catch {
            if MoveConflict.isConflict(error), let fresh: MoveCard = MoveConflict.card(from: error) {
                live = fresh
                await reload()
                if let picked, !picked.allSatisfy({ id in fresh.players.contains { $0.playerId == id } }) {
                    self.picked = nil
                }
                whatChanged = MoveWhatChanged.generic
            } else if MoveConflict.isConflict(error) {
                await reload()
                onDone(MoveCopy.changedAskAgain)
            } else {
                session.handle(error)
                toasts.error(error)
            }
        }
    }
}
