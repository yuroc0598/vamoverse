import SwiftUI
import VamoKit

enum LessonPaint {
    static let mainChat = Color(hex: 0x426D57)
    static let lineBorder = Color(hex: 0xCCDCD3)
    static let familyBorder = Color(hex: 0x8FC7AB)
}

private struct LessonRunner {
    let session: SessionStore
    let toasts: Toasts
    let navigator: Navigator

    enum Done: Sendable, Equatable {
        case done(LessonCard)
        case stale(LessonCard)
    }

    @MainActor
    func sendWaitlist(card: LessonCard) async -> Done? {
        do {
            let next = try await LessonTransport.waitlist(api: session.api, card: card)
            session.dataChanged()
            toasts.success(LessonCardShown.waitlistToast(card: next))
            return .done(next)
        } catch {
            return race(error, card: card)
        }
    }

    @MainActor
    func sendDecline(card: LessonCard) async -> Done? {
        do {
            let next = try await LessonTransport.decline(api: session.api, card: card)
            session.dataChanged()
            return .done(next)
        } catch {
            return race(error, card: card)
        }
    }

    @MainActor
    func sendRemove(card: LessonCard) async -> Done? {
        do {
            let next = try await LessonTransport.remove(api: session.api, card: card)
            session.dataChanged()
            return .done(next)
        } catch {
            return race(error, card: card)
        }
    }

    @MainActor
    func sendTakeBack(card: LessonCard) async -> Done? {
        do {
            let next = try await LessonTransport.takeBack(api: session.api, card: card)
            session.dataChanged()
            return .done(next)
        } catch {
            return race(error, card: card)
        }
    }

    @MainActor
    private func race(_ error: APIError, card: LessonCard) -> Done? {
        if error.status == 409 {
            session.dataChanged()
            if let fresh: LessonCard = MoveConflict.value(from: error, key: "card") {
                return .stale(fresh)
            }
        }
        session.handle(error)
        toasts.error(error)
        return nil
    }

    @MainActor
    func openNewLesson(card: LessonCard) {
        navigator.open(.newLesson(player: card.player.playerId, kind: card.kind == "hitting" ? "hitting" : "private", request: card.requestId), isProvider: true)
    }
}

struct LessonCardView: View {
    let card: LessonCard
    let viewerIsCoach: Bool
    let idPrefix: String
    let reload: (@MainActor () async -> Void)?
    @Environment(SessionStore.self) private var session
    @Environment(Toasts.self) private var toasts
    @Environment(Navigator.self) private var navigator
    @State private var current: LessonCard
    @State private var busy = false
    @State private var declining = false
    @State private var removing = false
    @State private var notice: String?

    init(card: LessonCard, viewerIsCoach: Bool, idPrefix: String, reload: (@MainActor () async -> Void)? = nil) {
        self.card = card
        self.viewerIsCoach = viewerIsCoach
        self.idPrefix = idPrefix
        self.reload = reload
        _current = State(initialValue: card)
    }

    private var shown: LessonCardShown.Shown {
        LessonCardShown.shown(card: current, viewerIsCoach: viewerIsCoach, timeZone: .current)
    }

    private var runner: LessonRunner { LessonRunner(session: session, toasts: toasts, navigator: navigator) }

    private var compact: Bool { shown.answer != nil && shown.buttons.isEmpty }

    var body: some View {
        VStack(spacing: 0) {
            band
            VStack(alignment: .leading, spacing: 8) {
                titleRow
                row(icon: "calendar", text: shown.length)
                if let level = shown.level {
                    row(icon: "person.badge.plus", text: level)
                }
                if !compact {
                    row(icon: "creditcard", text: shown.price)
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
                if shown.side == .family, shown.buttons.map(\.id) == ["take_back"] {
                    Divider()
                }
                buttonArea(shown.buttons)
            }
            .padding(14)
        }
        .background(EP.white, in: RoundedRectangle(cornerRadius: 16))
        .overlay(RoundedRectangle(cornerRadius: 16).strokeBorder(viewerIsCoach ? EP.hairline : LessonPaint.familyBorder, lineWidth: 1))
        .onChange(of: card) { _, new in current = new }
        .fullScreenCover(isPresented: $declining) {
            MoveOverlay {
                let question = LessonCardShown.declineQuestion(card: current)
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
        .fullScreenCover(isPresented: $removing) {
            MoveOverlay {
                let question = LessonCardShown.removeQuestion(card: current)
                MoveQuestionBox(title: question.title, titleId: "\(idPrefix).remove.title") {
                    Text(question.detail).font(.subheadline).foregroundStyle(SagePaint.secondaryText)
                    MoveBoxButton(title: "Remove", style: .red) { Task { await runRemove() } }
                        .accessibilityIdentifier("\(idPrefix).remove.confirm")
                    MoveBoxButton(title: "Back", style: .green) { removing = false }
                        .accessibilityIdentifier("\(idPrefix).remove.back")
                }
            }
        }
    }

    private var band: some View {
        HStack(spacing: 10) {
            Image(systemName: "person.badge.plus").font(.system(size: 18, weight: .bold))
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
            Image(systemName: "person.fill").font(.system(size: 18, weight: .semibold)).epText(.primary)
            Text(shown.title).font(.system(size: 16, weight: .bold)).epText(.primary)
        }
    }

    private func row(icon: String, text: String) -> some View {
        HStack(alignment: .top, spacing: 10) {
            Image(systemName: icon).font(.system(size: 18)).epText(.primary)
            Text(text).font(.system(size: 14)).epText(.primary)
        }
    }

    @ViewBuilder private func buttonArea(_ buttons: [LessonCardShown.Button]) -> some View {
        if buttons.contains(where: { $0.id == "remove" }) {
            VStack(spacing: 8) {
                ForEach(buttons, id: \.id) { lessonButton($0) }
            }
            .disabled(busy)
        } else if buttons.count >= 3 {
            VStack(spacing: 8) {
                HStack(spacing: 8) {
                    lessonButton(buttons[0])
                    lessonButton(buttons[1])
                }
                lessonButton(buttons[2])
            }
            .disabled(busy)
        } else if !buttons.isEmpty {
            HStack(spacing: 8) {
                ForEach(buttons, id: \.id) { lessonButton($0) }
            }
            .disabled(busy)
        }
    }

    @ViewBuilder private func lessonButton(_ button: LessonCardShown.Button) -> some View {
        if button.style == "danger" {
            Button { Task { await tap(button.id) } } label: {
                Text(button.label).font(.subheadline.weight(.semibold))
                    .frame(maxWidth: .infinity, minHeight: 44)
                    .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .foregroundStyle(EP.red)
            .accessibilityIdentifier("\(idPrefix).\(button.id)")
        } else if button.style == "outline" {
            Button { Task { await tap(button.id) } } label: {
                Text(button.label).font(.subheadline.weight(.semibold))
                    .frame(maxWidth: .infinity, minHeight: 44)
                    .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .epText(.primary)
            .background(EP.white, in: RoundedRectangle(cornerRadius: 22))
            .overlay(RoundedRectangle(cornerRadius: 22).strokeBorder(LessonPaint.lineBorder, lineWidth: 1))
            .accessibilityIdentifier("\(idPrefix).\(button.id)")
        } else {
            Button { Task { await tap(button.id) } } label: {
                Text(button.label).font(.subheadline.weight(.semibold))
                    .frame(maxWidth: .infinity, minHeight: 44)
                    .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .foregroundStyle(.white)
            .background(LessonPaint.mainChat, in: RoundedRectangle(cornerRadius: 22))
            .accessibilityIdentifier("\(idPrefix).\(button.id)")
        }
    }

    @MainActor private func tap(_ id: String) async {
        guard !busy else { return }
        switch id {
        case "pick":
            runner.openNewLesson(card: current)
        case "waitlist":
            await runWaitlist()
        case "decline":
            declining = true
        case "remove":
            removing = true
        case "take_back":
            await runTakeBack()
        default:
            break
        }
    }

    @MainActor private func runWaitlist() async {
        declining = false
        guard !busy else { return }
        busy = true
        defer { busy = false }
        guard let done = await runner.sendWaitlist(card: current) else { await reload?(); return }
        settle(done)
        await reload?()
    }

    @MainActor private func runDecline() async {
        declining = false
        guard !busy else { return }
        busy = true
        defer { busy = false }
        guard let done = await runner.sendDecline(card: current) else { await reload?(); return }
        settle(done)
        await reload?()
    }

    @MainActor private func runRemove() async {
        removing = false
        guard !busy else { return }
        busy = true
        defer { busy = false }
        guard let done = await runner.sendRemove(card: current) else { await reload?(); return }
        settle(done)
        await reload?()
    }

    @MainActor private func runTakeBack() async {
        guard !busy else { return }
        busy = true
        defer { busy = false }
        guard let done = await runner.sendTakeBack(card: current) else { await reload?(); return }
        settle(done)
        await reload?()
    }

    @MainActor private func settle(_ done: LessonRunner.Done) {
        switch done {
        case .done(let next):
            notice = nil
            current = next
        case .stale(let next):
            current = next
            notice = MoveCardStale.changed
        }
    }
}

struct TodoLessonRow: View {
    let item: TodoThread.Item
    let lesson: LessonCard
    let reload: (@MainActor () async -> Void)?
    @Environment(SessionStore.self) private var session
    @Environment(Toasts.self) private var toasts
    @Environment(Navigator.self) private var navigator
    @State private var current: LessonCard
    @State private var busy = false
    @State private var declining = false
    @State private var removing = false
    @State private var notice: String?

    init(item: TodoThread.Item, lesson: LessonCard, reload: (@MainActor () async -> Void)? = nil) {
        self.item = item
        self.lesson = lesson
        self.reload = reload
        _current = State(initialValue: lesson)
    }

    private var viewerIsCoach: Bool {
        CardSide.lessonViewerIsCoach(card: current, readerProviderId: session.account?.providerId, fallbackIsProvider: session.account?.isProvider ?? false)
    }

    private var shown: LessonCardShown.Shown {
        LessonCardShown.shown(card: current, viewerIsCoach: viewerIsCoach, timeZone: .current)
    }

    private var runner: LessonRunner { LessonRunner(session: session, toasts: toasts, navigator: navigator) }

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
                    familyButtons
                }
            } else {
                Text(item.outcome ?? "").font(.system(size: 13)).epText(.secondary).padding(.top, 4)
                    .accessibilityIdentifier("todo.outcome.\(item.id)")
            }
        }
        .onChange(of: lesson) { _, new in current = new }
        .accessibilityElement(children: .contain)
        .fullScreenCover(isPresented: $declining) {
            MoveOverlay {
                let question = LessonCardShown.declineQuestion(card: current)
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
        .fullScreenCover(isPresented: $removing) {
            MoveOverlay {
                let question = LessonCardShown.removeQuestion(card: current)
                MoveQuestionBox(title: question.title, titleId: "todo.\(item.id).remove.title") {
                    Text(question.detail).font(.subheadline).foregroundStyle(SagePaint.secondaryText)
                    MoveBoxButton(title: "Remove", style: .red) { Task { await runRemove() } }
                        .accessibilityIdentifier("todo.\(item.id).remove.confirm")
                    MoveBoxButton(title: "Back", style: .green) { removing = false }
                        .accessibilityIdentifier("todo.\(item.id).remove.back")
                }
            }
        }
    }

    private var coachLine: some View {
        HStack(alignment: .top, spacing: 12) {
            Avatar(name: askerFull, photoUrl: current.player.forChild != nil ? nil : current.player.photoUrl, size: 40)
            VStack(alignment: .leading, spacing: 4) {
                HStack(alignment: .top, spacing: 8) {
                    Text(item.title).font(.system(size: 16, weight: .bold)).epText(.primary)
                    Spacer(minLength: 8)
                    if let amount = item.amount?.text, !amount.isEmpty {
                        Text(amount).font(.system(size: 15, weight: .semibold)).epText(.primary).lineLimit(1)
                            .accessibilityIdentifier("todo.amount.\(item.id)")
                    }
                }
                Text(LessonCardFormat.todoLine(card: current)).font(.system(size: 14)).epText(.primary)
                if let note = shown.note {
                    Text(note).font(.system(size: 14)).epText(.primary).fixedSize(horizontal: false, vertical: true)
                }
                if let level = current.player.level, !level.isEmpty {
                    TodoTagLabel(text: level, itemId: item.id, grey: true)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .contentShape(Rectangle())
    }

    private var familyLine: some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(item.title).font(.system(size: 16, weight: .bold)).epText(.primary)
            HStack(spacing: 6) {
                Avatar(name: current.coach.name, photoUrl: nil, size: 20)
                Text(current.coach.name).font(.system(size: 14)).epText(.secondary)
            }
            if let note = familyNote {
                Text(note).font(.system(size: 14)).epText(.primary).fixedSize(horizontal: false, vertical: true)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .contentShape(Rectangle())
    }

    private var askerFull: String {
        current.askedBy?.name ?? current.player.name
    }

    private var familyNote: String? {
        guard let answer = shown.answer else { return nil }
        if let second = shown.answerSecond, !second.isEmpty {
            return "\(answer). \(second)"
        }
        return answer
    }

    @ViewBuilder private var coachButtons: some View {
        if !shown.buttons.isEmpty {
            HStack(spacing: 8) {
                ForEach(shown.buttons, id: \.id) { button in
                    if button.id == "decline" || button.id == "remove" {
                        Button { Task { await tap(button.id) } } label: {
                            Text(button.label).font(.system(size: 15, weight: .semibold))
                                .frame(minHeight: 44)
                                .contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                        .foregroundStyle(EP.red)
                        .accessibilityIdentifier("todo.\(item.id).\(button.id)")
                    } else if button.style == "outline" {
                        Button { Task { await tap(button.id) } } label: {
                            Text(button.label).font(.system(size: 15, weight: .semibold))
                                .frame(maxWidth: .infinity, minHeight: 44)
                                .contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                        .epText(.primary)
                        .background(EP.white, in: RoundedRectangle(cornerRadius: 22))
                        .overlay(RoundedRectangle(cornerRadius: 22).strokeBorder(LessonPaint.lineBorder, lineWidth: 1))
                        .accessibilityIdentifier("todo.\(item.id).\(button.id)")
                    } else {
                        Button { Task { await tap(button.id) } } label: {
                            Text(button.label).font(.system(size: 15, weight: .semibold))
                                .frame(maxWidth: .infinity, minHeight: 44)
                                .contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                        .foregroundStyle(.white)
                        .background(LessonPaint.mainChat, in: RoundedRectangle(cornerRadius: 22))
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
                    Button { Task { await tap(button.id) } } label: {
                        Text(button.label).font(.system(size: 15, weight: .semibold))
                            .padding(.horizontal, 16)
                            .frame(minHeight: 44)
                            .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .epText(.primary)
                    .background(EP.white, in: RoundedRectangle(cornerRadius: 22))
                    .overlay(RoundedRectangle(cornerRadius: 22).strokeBorder(LessonPaint.lineBorder, lineWidth: 1))
                    .accessibilityIdentifier("todo.\(item.id).\(button.id)")
                }
            }
            .padding(.top, 8)
            .disabled(busy)
        }
    }

    @MainActor private func tap(_ id: String) async {
        guard !busy else { return }
        switch id {
        case "pick":
            runner.openNewLesson(card: current)
        case "waitlist":
            await runWaitlist()
        case "decline":
            declining = true
        case "remove":
            removing = true
        case "take_back":
            await runTakeBack()
        default:
            break
        }
    }

    @MainActor private func runWaitlist() async {
        declining = false
        guard !busy else { return }
        busy = true
        defer { busy = false }
        guard let done = await runner.sendWaitlist(card: current) else { await reload?(); return }
        settle(done)
        await reload?()
    }

    @MainActor private func runDecline() async {
        declining = false
        guard !busy else { return }
        busy = true
        defer { busy = false }
        guard let done = await runner.sendDecline(card: current) else { await reload?(); return }
        settle(done)
        await reload?()
    }

    @MainActor private func runRemove() async {
        removing = false
        guard !busy else { return }
        busy = true
        defer { busy = false }
        guard let done = await runner.sendRemove(card: current) else { await reload?(); return }
        settle(done)
        await reload?()
    }

    @MainActor private func runTakeBack() async {
        guard !busy else { return }
        busy = true
        defer { busy = false }
        guard let done = await runner.sendTakeBack(card: current) else { await reload?(); return }
        settle(done)
        await reload?()
    }

    @MainActor private func settle(_ done: LessonRunner.Done) {
        switch done {
        case .done(let next):
            notice = nil
            current = next
        case .stale(let next):
            current = next
            notice = MoveCardStale.changed
        }
    }
}
