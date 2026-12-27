import SwiftUI
import VamoKit

struct TodoThreadScreen: View {
    @Environment(\.dismiss) private var dismiss
    @Environment(SessionStore.self) private var session
    @Environment(\.scenePhase) private var scenePhase
    @State private var gate = TodoReadGate<TodoThread>()
    @State private var doneOpen = false
    @State private var failed = false

    private var scope: TodoReadScope {
        let confirmed = session.account != nil && session.confirmedGeneration == session.signInGeneration
        return TodoReadScope(userId: confirmed ? session.account?.userId : nil, generation: session.signInGeneration)
    }

    var body: some View {
        EPPageScreen(title: nil, header: {
            EPPageHeader(title: TodoThreadCopy.title, back: { dismiss() })
        }) {
            content
        }
        .task { await load() }
        .onChange(of: session.dataVersion) { _, _ in Task { await load() } }
        .onChange(of: scenePhase) { _, phase in if phase == .active { Task { await load() } } }
        .onChange(of: scope) { _, current in
            gate.scopeChanged(current: current)
            doneOpen = false
            Task { await load() }
        }
        .accessibilityIdentifier("todo.thread")
    }

    @ViewBuilder private var content: some View {
        if let thread = gate.value(for: scope) {
            ScrollView {
                VStack(alignment: .leading, spacing: 12) {
                    openLabel(thread)
                    openCard(thread)
                    doneSection(thread)
                }
                .epSheetPadding()
                .padding(.vertical, 12)
                .frame(maxWidth: .infinity, alignment: .leading)
            }
            .refreshable { await load() }
        } else if failed {
            VStack(spacing: 12) {
                Text(TodoThreadCopy.unavailable).epText(.secondary)
                Button(TodoThreadCopy.tryAgain) { Task { await load() } }.buttonStyle(EPButtonStyle(role: .primary, fillsWidth: false))
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .accessibilityIdentifier("todo.failed")
        } else {
            ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity).accessibilityIdentifier("todo.loading")
        }
    }

    private func openLabel(_ thread: TodoThread) -> some View {
        HStack(spacing: 8) {
            Text(TodoThreadCopy.open).font(.system(size: 15, weight: .bold)).epText(.primary)
            Text("\(thread.count)").font(.system(size: 13, weight: .semibold)).epText(.secondary)
                .accessibilityLabel("\(thread.count) open")
        }
        .frame(minHeight: 20, alignment: .leading)
        .accessibilityIdentifier("todo.count")
    }

    @ViewBuilder private func openCard(_ thread: TodoThread) -> some View {
        VStack(alignment: .leading, spacing: 13) {
            if thread.open.isEmpty {
                Text(TodoThreadCopy.empty).font(.system(size: 14)).epText(.secondary)
                    .padding(.vertical, 12)
                    .accessibilityIdentifier("todo.empty")
            }
            ForEach(thread.open) { item in
                if item.change != nil {
                    TodoMoveRow(item: item, otherName: nil, reload: load)
                        .todoCard()
                } else if item.kind == "pay" {
                    TodoBillRow(item: item, reload: load)
                        .todoCard()
                } else if item.kind == "attendance", let attendance = item.attendance {
                    TodoAttendanceFaces(item: item, attendance: attendance, reload: load)
                        .todoCard()
                } else if item.kind == "invite", let invite = item.invite {
                    TodoInviteRow(item: item, invite: invite, reload: load)
                        .todoCard()
                } else if let join = item.join {
                    TodoJoinRow(item: item, join: join, reload: load)
                        .todoCard()
                } else if let lesson = item.lessonRequest {
                    TodoLessonRow(item: item, lesson: lesson, reload: load)
                        .todoCard()
                } else {
                    TodoThreadRow(item: item, reload: load)
                        .todoCard()
                }
            }
        }
    }

    @ViewBuilder private func doneSection(_ thread: TodoThread) -> some View {
        Button { doneOpen.toggle() } label: {
            HStack(spacing: 9) {
                Text(TodoThreadCopy.doneToggle(count: thread.done.count)).font(.system(size: 14, weight: .semibold)).epText(.primary)
                Spacer(minLength: 0)
                Image(systemName: "chevron.right").font(.system(size: 13, weight: .semibold)).epText(.accent)
                    .rotationEffect(.degrees(doneOpen ? 90 : 0))
                    .accessibilityHidden(true)
            }
            .frame(minHeight: 47)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier("todo.done.toggle")
        .accessibilityValue(doneOpen ? "Expanded" : "Collapsed")
        .epRow()
        if doneOpen {
            if thread.done.isEmpty {
                Text(TodoThreadCopy.noDone).font(.system(size: 14)).epText(.secondary).padding(.vertical, 12)
                    .accessibilityIdentifier("todo.done.empty")
                    .epRow()
            }
            VStack(spacing: 13) {
                ForEach(thread.done) { item in
                    if item.change != nil {
                        TodoMoveRow(item: item, otherName: nil, reload: load)
                            .todoCard()
                    } else if item.kind == "pay" {
                        TodoBillRow(item: item, reload: load)
                            .todoCard()
                    } else if let join = item.join {
                        TodoJoinRow(item: item, join: join, reload: load)
                            .todoCard()
                    } else if let lesson = item.lessonRequest {
                        TodoLessonRow(item: item, lesson: lesson, reload: load)
                            .todoCard()
                    } else {
                        TodoThreadRow(item: item, reload: load)
                            .todoCard()
                    }
                }
            }
        }
    }

    private func load() async {
        while let ticket = gate.begin(current: scope) {
            let fetched = try? await session.api.run(.getTodoThread, TodoThreadInput())
            if !gate.finish(ticket, result: fetched, current: scope) { break }
            if fetched == nil { break }
        }
        failed = gate.value(for: scope) == nil
    }
}

struct TodoThreadRow: View {
    let item: TodoThread.Item
    let reload: @MainActor () async -> Void
    @Environment(SessionStore.self) private var session
    @Environment(Navigator.self) private var navigator

    var body: some View {
        HStack(alignment: .top, spacing: 12) {
            TodoDayLeaf(days: item.days, sessionKind: item.sessionKind, fallback: nil, yellow: false, timeZone: TimeZone(identifier: defaultTimeZone) ?? .current, idSuffix: item.id)
            VStack(alignment: .leading, spacing: 4) {
                Button {
                    navigator.open(AppLink.todoItem(id: item.id), isProvider: session.account?.isProvider ?? false)
                } label: {
                    TodoThreadSummary(item: item).frame(maxWidth: .infinity, alignment: .leading).contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityIdentifier("todo.row.\(item.id)")
                if let dueAt = item.dueAt, !item.isDone {
                    TodoDueCapsule(dueAt: dueAt, isDueSoon: item.isDueSoon, kind: item.kind, timeZone: TimeZone(identifier: defaultTimeZone) ?? .current, itemId: item.id, dueKind: item.dueKind, held: item.held)
                }
                TodoThreadActionLine(item: item, reload: reload)
            }
        }
        .padding(.vertical, 4)
    }
}

struct TodoThreadSummary: View {
    let item: TodoThread.Item

    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(item.title).font(.system(size: 15, weight: .semibold)).epText(.primary).multilineTextAlignment(.leading)
            Text(item.secondLine).font(.system(size: 13)).epText(.secondary).fixedSize(horizontal: false, vertical: true)
        }
        .frame(minHeight: 44, alignment: .leading)
        .accessibilityElement(children: .combine)
    }
}

private extension View {
    func todoCard() -> some View {
        self
            .padding(12)
            .background(EP.white, in: RoundedRectangle(cornerRadius: EmeraldPearl.Geometry.cardRadius, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: EmeraldPearl.Geometry.cardRadius, style: .continuous).strokeBorder(EP.hairline, lineWidth: 1))
    }
}

struct TodoThreadActionLine: View {
    let item: TodoThread.Item
    let reload: @MainActor () async -> Void
    let fillSecondary: Bool
    @Environment(SessionStore.self) private var session
    @Environment(Toasts.self) private var toasts
    @Environment(Navigator.self) private var navigator
    @State private var confirming: TodoList.Action?
    @State private var confirmingSent: SentConfirmation?
    @State private var declineInvite: DeclineInviteRequest?
    @State private var busy = false
    @State private var bookingPage: HostedPage?
    @State private var checkoutPage: HostedPage?
    @State private var checkoutRegistrationId: String?

    private struct SentConfirmation {
        let action: TodoList.Action
        let method: String?
        var methods: [String] = []
    }

    private var sentAmount: String {
        if let cents = item.amount?.cents { return VamoFormat.money(abs(cents)) }
        return item.amount?.text ?? ""
    }

    private var sentCoachFirst: String {
        guard let name = item.payee?.name else { return "" }
        return name.split(separator: " ").first.map(String.init) ?? name
    }

    private var sentItemName: String? {
        guard item.title.hasPrefix("Pay for ") else { return nil }
        let rest = String(item.title.dropFirst("Pay for ".count))
        return rest.isEmpty ? nil : rest
    }

    private func sentTitle(_ pending: SentConfirmation) -> String {
        let methodLabel = pending.methods.count > 1 ? nil : pending.method.map(moneyMethodLabel)
        return SentConfirmCopy.question(amount: sentAmount, coachFirst: sentCoachFirst, methodLabel: methodLabel, item: sentItemName)
    }

    private func sentMessage(_ pending: SentConfirmation) -> String {
        if pending.methods.count > 1 {
            return SentConfirmCopy.paidCaution(amount: sentAmount, coachFirst: sentCoachFirst)
        }
        return SentConfirmCopy.message(amount: sentAmount, coachName: item.payee?.name ?? "")
    }

    private func sentOptions(_ pending: SentConfirmation) -> [(id: String, label: String)] {
        if pending.methods.count > 1 {
            return pending.methods.map { (id: $0, label: SentConfirmCopy.paidBy(moneyMethodLabel($0))) }
        }
        return [(id: "yes", label: SentConfirmCopy.confirm)]
    }

    init(item: TodoThread.Item, reload: @escaping @MainActor () async -> Void, fillSecondary: Bool = false) {
        self.item = item
        self.reload = reload
        self.fillSecondary = fillSecondary
    }

    var body: some View {
        Group {
            if item.primary != nil || !extraActions.isEmpty {
                HStack(spacing: 16) {
                    if let primary = item.primary { button(primary, role: .primary) }
                    ForEach(extraActions, id: \.key) { action in
                        textButton(action, role: action.confirm != nil ? .destructive : .secondary)
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
            }
        }
        .disabled(busy)
        .bookingCheckout($bookingPage) { _ in Task { await reload() } }
        .checkoutSession($checkoutPage) { _ in
            Task {
                await reload()
                if let id = checkoutRegistrationId {
                    checkoutRegistrationId = nil
                    navigator.open(.registration(id: id, token: nil), isProvider: session.account?.isProvider ?? false)
                }
            }
        }
        .fullScreenCover(isPresented: Binding { confirmingSent != nil } set: { if !$0 { confirmingSent = nil } }) {
            if let pending = confirmingSent {
                SentQuestionBox(title: sentTitle(pending), message: sentMessage(pending),
                                options: sentOptions(pending), backTitle: pending.methods.count > 1 ? SentConfirmCopy.methodCancel : SentConfirmCopy.back,
                                onPick: { id in confirmingSent = nil; Task { await run(pending.action, method: pending.methods.count > 1 ? id : pending.method) } },
                                onBack: { confirmingSent = nil })
                .presentationBackground(.clear)
            }
        }
        .confirmCardCover(isPresented: Binding { confirming != nil } set: { if !$0 { confirming = nil } }) {
            if let action = confirming, let confirm = action.confirm {
                EPConfirmCard(
                    title: confirm.text,
                    message: TodoThreadCopy.moneyKinds.contains(item.kind) ? TodoThreadCopy.confirmMoneyNote : nil,
                    actionLabel: confirm.confirmLabel,
                    cardId: "todo.confirm",
                    goId: "todo.confirm.yes",
                    backId: "todo.confirm.back",
                    onAction: { Task { await run(action) } },
                    onBack: { confirming = nil },
                    actionTone: TodoThreadCopy.moneyKinds.contains(item.kind) ? .confirm : .destructive,
                    backLabel: TodoThreadCopy.cancel
                )
            }
        }
        .confirmCardCover(isPresented: Binding { declineInvite != nil } set: { if !$0 { declineInvite = nil } }) {
            if let request = declineInvite {
                DeclineInviteSheet(request: request) { declineInvite = nil; Task { await reload() } }
            }
        }
    }

    private var extraActions: [TodoList.Action] {
        guard !item.isDone, item.kind != "attendance" else { return [] }
        return Array(item.actions.dropFirst())
    }

    private func button(_ action: TodoList.Action, role: EPButtonRole) -> some View {
        Button(action.label) { tap(action) }
            .font(.subheadline.weight(.semibold))
            .foregroundStyle(EP.white)
            .padding(.horizontal, item.kind == "attendance" ? 6 : 10)
            .frame(minHeight: 44)
            .background(EP.green, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
            .accessibilityIdentifier("todo.\(item.kind).\(action.key)")
    }

    private func textButton(_ action: TodoList.Action, role: EPButtonRole) -> some View {
        Button(action.label) { tap(action) }
            .font(.subheadline.weight(.semibold))
            .foregroundStyle(fillSecondary ? TodoLinePaint.iPaidInk : (role == .destructive ? EP.red : EP.green))
            .padding(.horizontal, fillSecondary ? 12 : 0)
            .frame(minHeight: 44)
            .background(fillSecondary ? TodoLinePaint.iPaidFill : Color.clear, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
            .accessibilityIdentifier("todo.\(item.kind).\(action.key)")
    }

    private func tap(_ action: TodoList.Action) {
        if action.command == "events.declineInvite",
           case .object(let input)? = action.input, case .string(let id)? = input["registrationId"] {
            declineInvite = DeclineInviteRequest(registrationId: id, token: nil, hostFirst: sentCoachFirst.isEmpty ? "The coach" : sentCoachFirst, timeRange: nil, priceText: nil, timeZone: TimeZone.current.identifier)
            return
        }
        if action.key == "iPaid", let methods = action.methods, !methods.isEmpty {
            var seen = Set<String>()
            let unique = methods.filter { seen.insert($0).inserted }
            if unique.count == 1, let sole = unique.first {
                confirmingSent = SentConfirmation(action: action, method: sole, methods: unique)
            } else {
                confirmingSent = SentConfirmation(action: action, method: nil, methods: unique)
            }
            return
        }
        switch TodoActionPlan.plan(action, confirmed: false) {
        case .open(let path):
            navigator.open(AppLink.parse(path), isProvider: session.account?.isProvider ?? false)
        case .confirm:
            confirming = action
        case .run:
            Task { await run(action) }
        case .messageRequest, .unavailable:
            break
        }
    }

    private func run(_ action: TodoList.Action, method: String? = nil) async {
        guard !busy, case .run(let request) = TodoActionPlan.plan(action, confirmed: true) else { return }
        busy = true
        defer { busy = false }
        var body = request.body
        if action.key == "iPaid", case .object(var fields) = body ?? .object([:]) {
            if let cents = item.amount?.cents { fields["seenAmountCents"] = .number(Double(abs(cents))) }
            if let method { fields["method"] = .string(method) }
            body = .object(fields)
        } else if let method, case .object(var fields) = body ?? .object([:]) {
            fields["method"] = .string(method)
            body = .object(fields)
        }
        guard let output = await perform(session, toasts, onError: { [action, method] error in
            if openStoppedScreen(error, action: action) { return }
            guard action.key == "iPaid", error.reason == "amount_changed" || error.reason == "nothing_owed" else { return }
            Task { @MainActor in
                await reload()
                if error.reason == "amount_changed" { confirmingSent = SentConfirmation(action: action, method: method) }
            }
        }, refresh: false, resolveError: action.key == "iPaid" ? { error in
            if error.reason == "amount_changed", let cents = error.detailNumber("amountCents") {
                return SentConfirmCopy.changedAmount(VamoFormat.money(cents))
            }
            if error.reason == "nothing_owed" { return SentConfirmCopy.nothingOwed }
            return error.message
        } : nil, { () async throws(APIError) in try await session.api.runAction(request.method, request.path, body, as: JSONValue.self) }) else { return }
        session.dataChanged()
        confirming = nil
        if case .object(let fields) = output,
           case .string(let link)? = fields["checkoutUrl"], let url = URL(string: link) {
            if case .string(let bookingId)? = action.input?["bookingId"],
               let page = HostedPage.booking(url: url, bookingId: bookingId, capturedViewer: checkoutScope(session), session: session) {
                bookingPage = page
            } else {
                if case .object(let input)? = action.input, case .string(let id)? = input["registrationId"] {
                    checkoutRegistrationId = id
                }
                checkoutPage = HostedPage(url: url)
            }
            return
        }
        if case .object(let fields) = output, case .string(let message)? = fields["message"], !message.isEmpty {
            toasts.success(message)
        } else if action.key == "iPaid", let cents = item.amount?.cents {
            toasts.success(PackPay.doneMessage(method: method, coachFirst: sentCoachFirst, amountCents: abs(cents), serverMessage: nil))
        }
        await reload()
    }

    private func openStoppedScreen(_ error: APIError, action: TodoList.Action) -> Bool {
        var fallback: [String] = []
        if case .object(let input)? = action.input, case .string(let id)? = input["registrationId"] { fallback = [id] }
        guard let ids = SpotStop.ids(error: error, fallback: fallback), !ids.isEmpty else { return false }
        confirming = nil
        navigator.open(.registration(id: ids[0], token: nil), isProvider: session.account?.isProvider ?? false)
        return true
    }
}

struct TodoAttendanceFaces: View {
    let item: TodoThread.Item
    let reload: (@MainActor () async -> Void)?
    @Environment(SessionStore.self) private var session
    @Environment(Navigator.self) private var navigator
    @Environment(Toasts.self) private var toasts
    @State private var shown: TodoAttendanceData
    @State private var present: [String: Bool]
    @State private var busy = false
    @State private var notice: String?

    init(item: TodoThread.Item, attendance: TodoAttendanceData, reload: (@MainActor () async -> Void)? = nil) {
        self.item = item
        self.reload = reload
        _shown = State(initialValue: attendance)
        _present = State(initialValue: Dictionary(uniqueKeysWithValues: attendance.players.map { ($0.playerId, $0.present) }))
    }

    private var saveRequest: TodoList.ActionRequest? {
        item.actions.first(where: { $0.request != nil })?.request
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            Button {
                navigator.open(AppLink.todoItem(id: item.id), isProvider: session.account?.isProvider ?? false)
            } label: {
                HStack(alignment: .top, spacing: 12) {
                    TodoDayLeaf(days: item.days, sessionKind: item.sessionKind, fallback: nil, yellow: false, timeZone: TimeZone(identifier: defaultTimeZone) ?? .current, idSuffix: item.id)
                    VStack(alignment: .leading, spacing: 2) {
                        (Text(item.title).fontWeight(.bold) + Text(" Who came?"))
                            .font(.system(size: 16)).epText(.primary)
                        Text(item.secondLine).font(.system(size: 13)).epText(.secondary)
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                }
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityIdentifier("todo.row.\(item.id)")
            AgendaFlow(spacing: 8) {
                ForEach(shown.players) { player in
                    faceButton(player)
                }
            }
            .accessibilityElement(children: .contain)
            .accessibilityLabel("\(item.title) attendance")
            let lines = TodoAttendanceLines.moneyLines(players: shown.players, present: present)
            if !lines.isEmpty {
                VStack(alignment: .leading, spacing: 4) {
                    ForEach(lines.indices, id: \.self) { index in
                        Text(lines[index]).font(.system(size: 14, weight: .semibold)).foregroundStyle(Color(hex: 0x1D2124))
                    }
                }
            }
            if let notice {
                Text(notice).font(.system(size: 13, weight: .medium)).foregroundStyle(Color(hex: 0x5A3A00))
                    .padding(.horizontal, 8).padding(.vertical, 4)
                    .background(Color(hex: 0xFFF1CF), in: RoundedRectangle(cornerRadius: 8))
                    .accessibilityIdentifier("todo.attendance.notice.\(item.id)")
            }
            Button { Task { await save() } } label: {
                Text(TodoAttendanceLines.saveLabel(players: shown.players, present: present))
                    .padding(.horizontal, 16).padding(.vertical, 2)
            }
            .buttonStyle(EPButtonStyle(role: .primary, fillsWidth: false, minHeight: 44))
            .disabled(busy || saveRequest == nil)
            .accessibilityIdentifier("todo.attendance.faces.save")
        }
    }

    private func faceButton(_ player: TodoAttendancePlayer) -> some View {
        let here = TodoAttendanceLines.isPresent(player, present: present)
        return Button {
            guard !busy else { return }
            present[player.playerId] = !here
        } label: {
            VStack(spacing: 4) {
                ZStack(alignment: .bottomTrailing) {
                    Avatar(name: player.name, photoUrl: player.photoUrl, size: 40)
                        .opacity(here ? 1 : 0.6)
                    ZStack {
                        Circle().fill(here ? Color(hex: 0x2E7D4F) : Color(hex: 0xA7202D))
                        Image(systemName: here ? "checkmark" : "xmark")
                            .font(.system(size: 11, weight: .bold)).foregroundStyle(.white)
                    }
                    .frame(width: 20, height: 20)
                    .overlay(Circle().stroke(Color.white, lineWidth: 2))
                    .offset(x: 4, y: 4)
                }
                .padding(.trailing, 4).padding(.bottom, 4)
                Text(TodoAttendanceLines.firstName(player.name)).font(.system(size: 12, weight: .medium))
                    .foregroundStyle(here ? Color(hex: 0x1D2124) : Color(hex: 0xA7202D))
                    .strikethrough(!here, color: here ? .clear : Color(hex: 0xA7202D))
            }
            .frame(minWidth: 44, minHeight: 44).contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .disabled(busy)
        .accessibilityLabel("\(player.name), \(here ? "present" : "absent")")
        .accessibilityAddTraits(here ? [] : .isSelected)
        .accessibilityIdentifier("todo.attendance.face.\(player.playerId)")
    }

    @MainActor private func save() async {
        guard !busy, let request = saveRequest else { return }
        busy = true
        defer { busy = false }
        let body = TodoAttendanceLines.saveBody(version: shown.version, absentIds: TodoAttendanceLines.absentIds(players: shown.players, present: present))
        do {
            _ = try await session.api.runAction(request.method, request.path, body, as: JSONValue.self)
            toasts.success("Saved")
            await reload?()
        } catch {
            if let current = TodoAttendanceLines.conflictData(from: error) {
                shown = current
                present = Dictionary(uniqueKeysWithValues: current.players.map { ($0.playerId, $0.present) })
                notice = TodoAttendanceLines.changed
                await reload?()
            } else {
                session.handle(error)
                toasts.error(error)
            }
        }
    }
}
