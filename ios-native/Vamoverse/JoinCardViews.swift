import SwiftUI
import VamoKit

enum JoinPaint {
    static let mainChat = Color(hex: 0x426D57)
    static let lineBorder = Color(hex: 0xCCDCD3)
    static let dangerInk = Color(hex: 0xA7202D)
    static let newChip = Color(hex: 0xFFF1CF)
}

private struct JoinRunner {
    let session: SessionStore
    let toasts: Toasts
    let navigator: Navigator

    enum AcceptDone: Sendable, Equatable {
        case done(JoinCard)
        case askFull(JoinCard)
        case stale(JoinCard)
    }

    enum Done: Sendable, Equatable {
        case done(JoinCard)
        case stale(JoinCard)
    }

    @MainActor
    func sendAccept(card: JoinCard, allowOverLimit: Bool, toldName: String? = nil) async -> AcceptDone? {
        do {
            let next = try await JoinTransport.accept(api: session.api, card: card, allowOverLimit: allowOverLimit)
            session.dataChanged()
            toasts.success(JoinCardShown.acceptToast(card: next, toldName: toldName))
            return .done(next)
        } catch {
            if error.status == 409 {
                session.dataChanged()
                let fresh: JoinCard? = MoveConflict.value(from: error, key: "card")
                if error.reason == "class_full" {
                    return .askFull(fresh ?? card)
                }
                if let fresh {
                    return .stale(fresh)
                }
            }
            session.handle(error)
            toasts.error(error)
            return nil
        }
    }

    @MainActor
    func sendWaitlist(card: JoinCard, toldName: String? = nil) async -> Done? {
        do {
            let next = try await JoinTransport.waitlist(api: session.api, card: card)
            session.dataChanged()
            toasts.success(JoinCardShown.waitlistToast(card: next, toldName: toldName))
            return .done(next)
        } catch {
            return race(error, card: card)
        }
    }

    @MainActor
    func sendDecline(card: JoinCard) async -> Done? {
        do {
            let next = try await JoinTransport.decline(api: session.api, card: card)
            session.dataChanged()
            return .done(next)
        } catch {
            return race(error, card: card)
        }
    }

    @MainActor
    func sendTakeBack(card: JoinCard) async -> Done? {
        do {
            let next = try await JoinTransport.takeBack(api: session.api, card: card, token: nil)
            session.dataChanged()
            toasts.success(JoinCardShown.takeBackToast)
            return .done(next)
        } catch {
            return race(error, card: card)
        }
    }

    @MainActor
    private func race(_ error: APIError, card: JoinCard) -> Done? {
        if error.status == 409 {
            session.dataChanged()
            if let fresh: JoinCard = MoveConflict.value(from: error, key: "card") {
                return .stale(fresh)
            }
        }
        session.handle(error)
        toasts.error(error)
        return nil
    }

    @MainActor
    func openSession(_ card: JoinCard, isProvider: Bool) {
        navigator.open(AppLink.parse("/sessions/\(card.klass.sessionId)"), isProvider: isProvider)
    }
}

struct JoinCardView: View {
    let card: JoinCard
    let viewerIsCoach: Bool
    let idPrefix: String
    let otherName: String?
    let reload: (@MainActor () async -> Void)?
    @Environment(SessionStore.self) private var session
    @Environment(Toasts.self) private var toasts
    @Environment(Navigator.self) private var navigator
    @State private var current: JoinCard
    @State private var busy = false
    @State private var declining = false
    @State private var askingFull = false
    @State private var notice: String?

    init(card: JoinCard, viewerIsCoach: Bool, idPrefix: String, otherName: String? = nil, reload: (@MainActor () async -> Void)? = nil) {
        self.card = card
        self.viewerIsCoach = viewerIsCoach
        self.idPrefix = idPrefix
        self.otherName = otherName
        self.reload = reload
        _current = State(initialValue: card)
    }

    private var zone: TimeZone { JoinCardShown.zone(fallback: TimeZone(identifier: defaultTimeZone) ?? .current) }

    private var told: String? { JoinCardShown.toldName(card: current, otherName: otherName) }

    private var shown: JoinCardShown.Shown {
        JoinCardShown.shown(card: current, viewerIsCoach: viewerIsCoach, fallbackZone: TimeZone(identifier: defaultTimeZone) ?? .current, otherName: otherName, viewerPlayerId: session.account?.playerId)
    }

    private var runner: JoinRunner { JoinRunner(session: session, toasts: toasts, navigator: navigator) }

    private var compact: Bool { shown.answer != nil && shown.buttons.isEmpty }

    var body: some View {
        VStack(spacing: 0) {
            band
            VStack(alignment: .leading, spacing: 8) {
                titleRow
                if let dayTime = shown.dayTime {
                    row(icon: "calendar", text: dayTime, changed: changed(field: "time"))
                }
                if let level = shown.level {
                    row(icon: "person", text: level, changed: nil)
                }
                if !compact, let place = shown.place {
                    row(icon: "mappin", text: place, changed: changed(field: "place"))
                }
                if !compact {
                    row(icon: "creditcard", text: shown.price, changed: changed(field: "price"))
                }
                if !compact, let spots = shown.spots {
                    Text(spots).font(.system(size: 14, weight: .bold)).epText(.primary)
                }
                if let note = shown.note {
                    Text(note).font(.system(size: 14, weight: .bold)).epText(.primary).fixedSize(horizontal: false, vertical: true)
                }
                if let answer = shown.answer {
                    CardAnswerBox(first: answer, second: shown.answerSecond, tone: shown.answerTone, idPrefix: idPrefix, stacked: true)
                }
                if let notice {
                    Text(notice).font(.system(size: 13)).epText(.secondary)
                        .accessibilityIdentifier("\(idPrefix).notice")
                }
                buttonArea(shown.buttons)
            }
            .padding(14)
        }
        .background(EP.white, in: RoundedRectangle(cornerRadius: 16))
        .overlay(RoundedRectangle(cornerRadius: 16).strokeBorder(EP.hairline, lineWidth: 1))
        .onChange(of: card) { _, new in current = new }
        .fullScreenCover(isPresented: $declining) {
            MoveOverlay {
                let question = JoinCardShown.declineQuestion(card: current, toldName: told)
                MoveQuestionBox(title: question.title, titleId: "\(idPrefix).decline.title") {
                    Text(question.detail).font(.subheadline).foregroundStyle(SagePaint.secondaryText)
                    MoveBoxButton(title: "Decline", style: .red) { Task { await runDecline() } }
                        .accessibilityIdentifier("\(idPrefix).decline.confirm")
                    if shown.buttons.contains(where: { $0.id == "waitlist" }) {
                        MoveBoxButton(title: "Add to waitlist", style: .green) { Task { await runWaitlist() } }
                            .accessibilityIdentifier("\(idPrefix).decline.waitlist")
                    }
                    MoveBoxButton(title: "Back", style: .green) { declining = false }
                        .accessibilityIdentifier("\(idPrefix).decline.back")
                }
            }
        }
        .fullScreenCover(isPresented: $askingFull) {
            MoveOverlay {
                let question = JoinCardShown.acceptQuestion(card: current, fallbackZone: zone)
                MoveQuestionBox(title: question.title, titleId: "\(idPrefix).accept.title") {
                    Text(question.detail).font(.subheadline).foregroundStyle(SagePaint.secondaryText)
                    Button(question.confirm) { Task { await runAccept(allowOverLimit: true) } }
                        .buttonStyle(EPButtonStyle(role: .primary, minHeight: 48))
                        .accessibilityIdentifier("\(idPrefix).accept.confirm")
                    if shown.buttons.contains(where: { $0.id == "waitlist" }) {
                        MoveBoxButton(title: "Add to waitlist", style: .green) { Task { await runWaitlist() } }
                            .accessibilityIdentifier("\(idPrefix).accept.waitlist")
                    }
                    MoveBoxButton(title: "Back", style: .green) { askingFull = false }
                        .accessibilityIdentifier("\(idPrefix).accept.back")
                }
            }
        }
    }

    private var band: some View {
        HStack(spacing: 10) {
            Image(systemName: "person.2.fill").font(.system(size: 18, weight: .bold))
            Text(shown.band).font(.system(size: 14, weight: .bold))
            Spacer(minLength: 0)
        }
        .foregroundStyle(EP.ink)
        .padding(.vertical, 9).padding(.horizontal, 14)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(EP.headerMint, in: UnevenRoundedRectangle(topLeadingRadius: 16, topTrailingRadius: 16))
    }

    private var titleRow: some View {
        HStack(spacing: 10) {
            Image(systemName: "person.2.fill").font(.system(size: 18, weight: .semibold)).epText(.primary)
            Text(shown.title).font(.system(size: 16, weight: .bold)).epText(.primary)
        }
    }

    private func changed(field: String) -> JoinChangedRow? {
        shown.changedRows.first { $0.field == field }
    }

    private func row(icon: String, text: String, changed: JoinChangedRow?) -> some View {
        HStack(alignment: .top, spacing: 10) {
            Image(systemName: icon).font(.system(size: 18)).epText(.primary)
            if let changed {
                VStack(alignment: .leading, spacing: 4) {
                    Text(changed.old).font(.system(size: 14)).strikethrough(true, color: EP.red).epText(.primary)
                    Text(changed.new).font(.system(size: 14, weight: .bold)).epText(.primary)
                        .padding(.horizontal, 8).padding(.vertical, 2)
                        .background(JoinPaint.newChip, in: RoundedRectangle(cornerRadius: 8))
                }
            } else {
                Text(text).font(.system(size: 14)).epText(.primary)
            }
        }
    }

    @ViewBuilder private func buttonArea(_ buttons: [JoinCardShown.Button]) -> some View {
        if buttons.count >= 3 {
            VStack(spacing: 8) {
                HStack(spacing: 8) {
                    joinButton(buttons[0])
                    joinButton(buttons[1])
                }
                joinButton(buttons[2])
            }
            .disabled(busy)
        } else if !buttons.isEmpty {
            HStack(spacing: 8) {
                ForEach(buttons, id: \.id) { joinButton($0) }
            }
            .disabled(busy)
        }
    }

    @ViewBuilder private func joinButton(_ button: JoinCardShown.Button) -> some View {
        if button.style == "danger" {
            Button { Task { await tap(button.id) } } label: {
                Text(button.label).font(.system(size: 14, weight: .semibold))
                    .frame(maxWidth: .infinity, minHeight: 44)
                    .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .foregroundStyle(JoinPaint.dangerInk)
            .accessibilityIdentifier("\(idPrefix).\(button.id)")
        } else if button.style == "outline" {
            Button { Task { await tap(button.id) } } label: {
                Text(button.label).font(.system(size: 14, weight: .semibold))
                    .frame(maxWidth: .infinity, minHeight: 44)
                    .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .epText(.primary)
            .background(EP.white, in: RoundedRectangle(cornerRadius: 22))
            .overlay(RoundedRectangle(cornerRadius: 22).strokeBorder(JoinPaint.lineBorder, lineWidth: 1))
            .accessibilityIdentifier("\(idPrefix).\(button.id)")
        } else {
            Button { Task { await tap(button.id) } } label: {
                Text(button.label).font(.system(size: 14, weight: .semibold))
                    .frame(maxWidth: .infinity, minHeight: 44)
                    .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .foregroundStyle(.white)
            .background(JoinPaint.mainChat, in: RoundedRectangle(cornerRadius: 22))
            .accessibilityIdentifier("\(idPrefix).\(button.id)")
        }
    }

    @MainActor private func tap(_ id: String) async {
        guard !busy else { return }
        switch id {
        case "accept":
            if (current.klass.spotsLeft ?? 0) <= 0 {
                askingFull = true
            } else {
                await runAccept(allowOverLimit: false)
            }
        case "waitlist":
            await runWaitlist()
        case "decline":
            declining = true
        case "take_back":
            await runTakeBack()
        case "review", "ask_again":
            runner.openSession(current, isProvider: session.account?.isProvider ?? false)
        default:
            break
        }
    }

    @MainActor private func runAccept(allowOverLimit: Bool) async {
        askingFull = false
        declining = false
        guard !busy else { return }
        busy = true
        defer { busy = false }
        guard let done = await runner.sendAccept(card: current, allowOverLimit: allowOverLimit, toldName: told) else { await reload?(); return }
        switch done {
        case .done(let next):
            notice = nil
            current = next
        case .askFull(let next):
            current = next
            askingFull = true
            return
        case .stale(let next):
            current = next
            notice = MoveCardStale.changed
            return
        }
        await reload?()
    }

    @MainActor private func runWaitlist() async {
        declining = false
        askingFull = false
        guard !busy else { return }
        busy = true
        defer { busy = false }
        guard let done = await runner.sendWaitlist(card: current, toldName: told) else { await reload?(); return }
        if case .stale(let next) = done {
            current = next
            notice = MoveCardStale.changed
            return
        }
        if case .done(let next) = done {
            notice = nil
            current = next
        }
        await reload?()
    }

    @MainActor private func runDecline() async {
        declining = false
        guard !busy else { return }
        busy = true
        defer { busy = false }
        guard let done = await runner.sendDecline(card: current) else { await reload?(); return }
        if case .stale(let next) = done {
            current = next
            notice = MoveCardStale.changed
            return
        }
        if case .done(let next) = done {
            notice = nil
            current = next
        }
        await reload?()
    }

    @MainActor private func runTakeBack() async {
        guard !busy else { return }
        busy = true
        defer { busy = false }
        guard let done = await runner.sendTakeBack(card: current) else { await reload?(); return }
        if case .stale(let next) = done {
            current = next
            notice = MoveCardStale.changed
            return
        }
        if case .done(let next) = done {
            notice = nil
            current = next
        }
        await reload?()
    }
}

struct TodoJoinRow: View {
    let item: TodoThread.Item
    let join: JoinCard
    let reload: (@MainActor () async -> Void)?
    @Environment(SessionStore.self) private var session
    @Environment(Toasts.self) private var toasts
    @Environment(Navigator.self) private var navigator
    @State private var current: JoinCard
    @State private var busy = false
    @State private var declining = false
    @State private var askingFull = false
    @State private var notice: String?

    init(item: TodoThread.Item, join: JoinCard, reload: (@MainActor () async -> Void)? = nil) {
        self.item = item
        self.join = join
        self.reload = reload
        _current = State(initialValue: join)
    }

    private var viewerIsCoach: Bool {
        CardSide.joinViewerIsCoach(card: current, readerName: session.account?.displayName, askerName: item.people?.first?.name, fallbackIsProvider: session.account?.isProvider ?? false)
    }

    private var zone: TimeZone { JoinCardShown.zone(fallback: TimeZone(identifier: defaultTimeZone) ?? .current) }

    private var otherName: String? { item.people?.first?.name }

    private var told: String? { JoinCardShown.toldName(card: current, otherName: otherName) }

    private var shown: JoinCardShown.Shown {
        JoinCardShown.shown(card: current, viewerIsCoach: viewerIsCoach, fallbackZone: zone, otherName: otherName, viewerPlayerId: session.account?.playerId)
    }

    private var runner: JoinRunner { JoinRunner(session: session, toasts: toasts, navigator: navigator) }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            Button {
                navigator.open(AppLink.todoItem(id: item.id), isProvider: session.account?.isProvider ?? false)
            } label: {
                if viewerIsCoach {
                    coachLine
                } else {
                    familyLine
                }
            }
            .buttonStyle(.plain)
            .accessibilityIdentifier("todo.row.\(item.id)")
            if let notice {
                Text(notice).font(.system(size: 13)).epText(.secondary).padding(.top, 4)
                    .accessibilityIdentifier("todo.notice.\(item.id)")
            }
            if !item.isDone {
                if viewerIsCoach {
                    coachButtons
                } else {
                    familyButtons.padding(.leading, 60)
                }
            } else {
                Text(item.outcome ?? "").font(.system(size: 13)).epText(.secondary).padding(.top, 4)
                    .accessibilityIdentifier("todo.outcome.\(item.id)")
            }
        }
        .onChange(of: join) { _, new in current = new }
        .accessibilityElement(children: .contain)
        .fullScreenCover(isPresented: $declining) {
            MoveOverlay {
                let question = JoinCardShown.declineQuestion(card: current, toldName: told)
                MoveQuestionBox(title: question.title, titleId: "todo.\(item.id).decline.title") {
                    Text(question.detail).font(.subheadline).foregroundStyle(SagePaint.secondaryText)
                    MoveBoxButton(title: "Decline", style: .red) { Task { await runDecline() } }
                        .accessibilityIdentifier("todo.\(item.id).decline.confirm")
                    if shown.buttons.contains(where: { $0.id == "waitlist" }) {
                        MoveBoxButton(title: "Add to waitlist", style: .green) { Task { await runWaitlist() } }
                            .accessibilityIdentifier("todo.\(item.id).decline.waitlist")
                    }
                    MoveBoxButton(title: "Back", style: .green) { declining = false }
                        .accessibilityIdentifier("todo.\(item.id).decline.back")
                }
            }
        }
        .fullScreenCover(isPresented: $askingFull) {
            MoveOverlay {
                let question = JoinCardShown.acceptQuestion(card: current, fallbackZone: zone)
                MoveQuestionBox(title: question.title, titleId: "todo.\(item.id).accept.title") {
                    Text(question.detail).font(.subheadline).foregroundStyle(SagePaint.secondaryText)
                    Button(question.confirm) { Task { await runAccept(allowOverLimit: true) } }
                        .buttonStyle(EPButtonStyle(role: .primary, minHeight: 48))
                        .accessibilityIdentifier("todo.\(item.id).accept.confirm")
                    if shown.buttons.contains(where: { $0.id == "waitlist" }) {
                        MoveBoxButton(title: "Add to waitlist", style: .green) { Task { await runWaitlist() } }
                            .accessibilityIdentifier("todo.\(item.id).accept.waitlist")
                    }
                    MoveBoxButton(title: "Back", style: .green) { askingFull = false }
                        .accessibilityIdentifier("todo.\(item.id).accept.back")
                }
            }
        }
    }

    private var coachLine: some View {
        HStack(alignment: .top, spacing: 12) {
            TodoDayLeaf(days: item.days, sessionKind: item.sessionKind ?? "group", fallback: current.klass.startsAt, yellow: (item.days ?? []).contains { $0.changed }, timeZone: zone, idSuffix: item.id)
            Avatar(name: current.player.name, photoUrl: current.player.photoUrl, size: 24)
            VStack(alignment: .leading, spacing: 4) {
                HStack(alignment: .top, spacing: 8) {
                    (Text(current.player.name).fontWeight(.bold) + Text(" wants to join"))
                        .font(.system(size: 16)).epText(.primary)
                    Spacer(minLength: 8)
                    if let amount = item.amount?.text, !amount.isEmpty {
                        Text(amount).font(.system(size: 15, weight: .semibold)).epText(.primary).lineLimit(1)
                            .accessibilityIdentifier("todo.amount.\(item.id)")
                    }
                }
                Text(classWhen).font(.system(size: 14)).epText(.primary)
                if let note = shown.note {
                    Text(note).font(.system(size: 14)).epText(.primary).fixedSize(horizontal: false, vertical: true)
                }
                HStack(spacing: 8) {
                    if let level = levelTag {
                        TodoTagLabel(text: level, itemId: item.id)
                    }
                    TodoTagLabel(text: spotsTag, itemId: item.id)
                    TodoTagLabel(text: VamoFormat.money(current.klass.priceCents), itemId: item.id, suffix: ".price")
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .contentShape(Rectangle())
    }

    private var familyLine: some View {
        HStack(alignment: .top, spacing: 12) {
            TodoDayLeaf(days: item.days, sessionKind: item.sessionKind ?? "group", fallback: current.klass.startsAt, yellow: (item.days ?? []).contains { $0.changed }, timeZone: zone, idSuffix: item.id)
            VStack(alignment: .leading, spacing: 4) {
                Text(familyTitle).font(.system(size: 16, weight: .bold)).epText(.primary)
                HStack(spacing: 6) {
                    Avatar(name: current.coachName, photoUrl: nil, size: 20)
                    Text(coachWhen).font(.system(size: 14)).epText(.secondary)
                }
                if let note = familyNote {
                    Text(note).font(.system(size: 14)).epText(.primary).fixedSize(horizontal: false, vertical: true)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .contentShape(Rectangle())
    }

    private var classWhen: String {
        let range = JoinCardFormat.timeRange(startsAt: current.klass.startsAt, endsAt: current.klass.endsAt, timeZone: zone)
        if range.isEmpty { return current.klass.title }
        return "\(current.klass.title) · \(range)"
    }

    private var levelTag: String? {
        let parts = [item.level ?? current.player.level, JoinCardFormat.needsNote(item.levelNeeds ?? current.player.levelNote)].compactMap { $0 }.filter { !$0.isEmpty }
        if parts.isEmpty { return nil }
        return parts.joined(separator: " · ")
    }

    private var spotsTag: String {
        let left = (item.spotsLeft ?? current.klass.spotsLeft) ?? 0
        if left <= 0 { return "Full" }
        if left == 1 { return "1 spot left" }
        return "\(left) spots left"
    }

    private var familyTitle: String {
        JoinCardShown.isChanged(card: current) ? "\(current.klass.title) changed" : current.klass.title
    }

    private var coachWhen: String {
        let range = JoinCardFormat.timeRange(startsAt: current.klass.startsAt, endsAt: current.klass.endsAt, timeZone: zone)
        let coach = current.coachName.isEmpty ? "Your coach" : current.coachName
        if range.isEmpty { return coach }
        return "\(coach) · \(range)"
    }

    private var familyNote: String? {
        if JoinCardShown.isChanged(card: current) {
            guard let change = current.changedNote, !change.isEmpty else { return "You asked before that, so ask again." }
            return "\(change) You asked before that, so ask again."
        }
        if let answer = shown.answer {
            if let second = shown.answerSecond, !second.isEmpty {
                return "\(answer). \(second)"
            }
            return answer
        }
        return nil
    }

    @ViewBuilder private var coachButtons: some View {
        if !shown.buttons.isEmpty {
            HStack(spacing: 8) {
                ForEach(shown.buttons, id: \.id) { button in
                    if button.id == "decline" {
                        Button { Task { await tap(button.id) } } label: {
                            Text(button.label).font(.subheadline.weight(.semibold))
                                .frame(minHeight: 44)
                                .contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                        .foregroundStyle(EP.red)
                        .accessibilityIdentifier("todo.\(item.id).\(button.id)")
                    } else if button.style == "outline" {
                        Button { Task { await tap(button.id) } } label: {
                            Text(button.label).font(.subheadline.weight(.semibold))
                                .frame(maxWidth: .infinity, minHeight: 44)
                                .contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                        .epText(.primary)
                        .background(EP.white, in: RoundedRectangle(cornerRadius: 22))
                        .overlay(RoundedRectangle(cornerRadius: 22).strokeBorder(JoinPaint.lineBorder, lineWidth: 1))
                        .accessibilityIdentifier("todo.\(item.id).\(button.id)")
                    } else {
                        Button { Task { await tap(button.id) } } label: {
                            Text(button.label).font(.subheadline.weight(.semibold))
                                .frame(maxWidth: .infinity, minHeight: 44)
                                .contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                        .foregroundStyle(.white)
                        .background(JoinPaint.mainChat, in: RoundedRectangle(cornerRadius: 22))
                        .accessibilityIdentifier("todo.\(item.id).\(button.id)")
                    }
                }
            }
            .padding(.top, 8)
            .disabled(busy)
        }
    }

    @ViewBuilder private var familyButtons: some View {
        if !shown.buttons.isEmpty {
            HStack(spacing: 8) {
                ForEach(shown.buttons, id: \.id) { button in
                    if button.id == "take_back" {
                        Button { Task { await tap(button.id) } } label: {
                            Text(button.label).font(.subheadline.weight(.semibold))
                                .padding(.horizontal, 16)
                                .frame(minHeight: 44)
                                .contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                        .foregroundStyle(TodoLinePaint.iPaidInk)
                        .background(TodoLinePaint.iPaidFill, in: RoundedRectangle(cornerRadius: 22))
                        .accessibilityIdentifier("todo.\(item.id).\(button.id)")
                    } else {
                        Button { Task { await tap(button.id) } } label: {
                            Text(button.label).font(.subheadline.weight(.semibold))
                                .padding(.horizontal, 16)
                                .frame(minHeight: 44)
                                .contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                        .foregroundStyle(.white)
                        .background(JoinPaint.mainChat, in: RoundedRectangle(cornerRadius: 22))
                        .accessibilityIdentifier("todo.\(item.id).\(button.id)")
                    }
                }
            }
            .padding(.top, 8)
            .disabled(busy)
        }
    }

    @MainActor private func tap(_ id: String) async {
        guard !busy else { return }
        switch id {
        case "accept":
            if (current.klass.spotsLeft ?? 0) <= 0 {
                askingFull = true
            } else {
                await runAccept(allowOverLimit: false)
            }
        case "waitlist":
            await runWaitlist()
        case "decline":
            declining = true
        case "take_back":
            await runTakeBack()
        case "review", "ask_again":
            runner.openSession(current, isProvider: session.account?.isProvider ?? false)
        default:
            break
        }
    }

    @MainActor private func runAccept(allowOverLimit: Bool) async {
        askingFull = false
        declining = false
        guard !busy else { return }
        busy = true
        defer { busy = false }
        guard let done = await runner.sendAccept(card: current, allowOverLimit: allowOverLimit, toldName: told) else { await reload?(); return }
        switch done {
        case .done(let next):
            notice = nil
            current = next
        case .askFull(let next):
            current = next
            askingFull = true
            return
        case .stale(let next):
            current = next
            notice = MoveCardStale.changed
            return
        }
        await reload?()
    }

    @MainActor private func runWaitlist() async {
        declining = false
        askingFull = false
        guard !busy else { return }
        busy = true
        defer { busy = false }
        guard let done = await runner.sendWaitlist(card: current, toldName: told) else { await reload?(); return }
        if case .stale(let next) = done {
            current = next
            notice = MoveCardStale.changed
            return
        }
        if case .done(let next) = done {
            notice = nil
            current = next
        }
        await reload?()
    }

    @MainActor private func runDecline() async {
        declining = false
        guard !busy else { return }
        busy = true
        defer { busy = false }
        guard let done = await runner.sendDecline(card: current) else { await reload?(); return }
        if case .stale(let next) = done {
            current = next
            notice = MoveCardStale.changed
            return
        }
        if case .done(let next) = done {
            notice = nil
            current = next
        }
        await reload?()
    }

    @MainActor private func runTakeBack() async {
        guard !busy else { return }
        busy = true
        defer { busy = false }
        guard let done = await runner.sendTakeBack(card: current) else { await reload?(); return }
        if case .stale(let next) = done {
            current = next
            notice = MoveCardStale.changed
            return
        }
        if case .done(let next) = done {
            notice = nil
            current = next
        }
        await reload?()
    }
}
