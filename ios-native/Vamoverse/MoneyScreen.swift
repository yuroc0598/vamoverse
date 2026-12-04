import SwiftUI
import VamoKit

enum MoneyPart: String, CaseIterable, Hashable {
    case getPaid, pay

    var title: String {
        switch self {
        case .getPaid: Labels.shared.moneyPage("youGetPaid", fallback: "You get paid")
        case .pay: Labels.shared.moneyPage("youPay", fallback: "You pay")
        }
    }
}

struct MoneyScreen: View {
    var isProvider = true
    var month: String?
    var host: MoneyHost = .money(month: nil)
    @State private var part: MoneyPart
    @State private var pays = false
    @Environment(SessionStore.self) private var session

    init(isProvider: Bool = true, month: String? = nil, part: MoneyPart = .getPaid, host: MoneyHost = .money(month: nil)) {
        self.isProvider = isProvider
        self.month = month
        self.host = host
        _part = State(initialValue: isProvider ? part : .pay)
        _pays = State(initialValue: part == .pay)
    }

    private var isLedger: Bool {
        #if DEBUG
        month == nil && host != .payments && UserDefaults.standard.bool(forKey: "VamoMoneyLedgerPreview")
        #else
        false
        #endif
    }

    var body: some View {
        Group {
            if isLedger {
                MoneyLedgerScreen()
                    .id(session.signInGeneration)
            } else {
                switch part {
                case .getPaid: YouGetPaidList(month: month == "" ? nil : month)
                case .pay: YouPayList()
                }
            }
        }
        .safeAreaInset(edge: .top, spacing: 0) {
            if isProvider {
                VStack(spacing: 0) {
                    HowIGetPaidEntry(host: host)
                    if !isLedger && MoneyNav.showsPicker(isProvider: isProvider, pays: pays) {
                        Picker("Money", selection: $part) {
                            ForEach(MoneyPart.allCases, id: \.self) { Text($0.title).tag($0) }
                        }
                        .pickerStyle(.segmented)
                        .padding(.horizontal)
                        .padding(.vertical, 8)
                        .background(.bar)
                        .accessibilityIdentifier("money.part")
                    }
                }
            }
        }
        .task {
            guard !isLedger, isProvider, !pays else { return }
            async let mine = try? session.api.run(.paymentsMine)
            async let toPay = try? session.api.run(.paymentsToPay)
            let (m, t) = await (mine, toPay)
            if !(t?.items.isEmpty ?? true) || !(m?.payments.isEmpty ?? true) || m?.card != nil { pays = true }
        }
        .navigationTitle(Labels.shared.moneyPage("title", fallback: "Money"))
    }
}

struct YouGetPaidList: View {
    @Environment(Navigator.self) private var navigator
    @Environment(SessionStore.self) private var session
    @Environment(Toasts.self) private var toasts
    @Environment(\.dynamicTypeSize) private var typeSize
    @State private var month: String?
    @State private var csv: SharedFile?
    @State private var exporting = false

    init(month: String? = nil) {
        _month = State(initialValue: month)
    }

    struct Data: Sendable {
        let money: MoneySummary
        let settings: ProviderSettings
        let plan: PlanInfo
        let sold: [SoldPackage]
        let report: MoneyMonth
        let currentMonth: String
    }

    private static func line(_ key: String) -> String { Labels.shared.moneyLine(key) }

    var body: some View {
        Loaded(load: load) { data, reload in
            let m = data.money
            let r = data.report
            let tz = data.settings.timezone
            List {
                Section {
                    if let notPaid = m.notPaidTodo {
                        Text(notPaid).font(.subheadline.weight(.medium)).listRowBackground(Color.yellow.opacity(0.12)).accessibilityIdentifier("money.notPaidTodo")
                    }
                    if let notice = navigator.coachNav?.moneyNotice {
                        NavigationLink(value: AppLink.payouts(returned: false)) { Text(notice).font(.subheadline) }
                            .listRowBackground(Color.yellow.opacity(0.12))
                            .accessibilityIdentifier("money.notice")
                    }
                    Picker("Period", selection: $month) {
                        Text(Self.line("last30Days")).tag(String?.none)
                        ForEach(VamoFormat.months(from: data.currentMonth, backTo: r.firstMonth, limit: 120), id: \.self) {
                            Text(VamoFormat.monthLabel($0)).tag(Optional($0))
                        }
                    }
                    .accessibilityIdentifier("money.period")
                    let fees = data.plan.current == "pro" ? "Vamoverse fee (Pro: none)" : "Vamoverse fee (\(percent(data.plan.plans.free.feeBps))% of card payments)"
                    LazyVGrid(columns: Array(repeating: GridItem(.flexible()), count: typeSize.isAccessibilitySize ? 1 : 2), spacing: 12) {
                        if month != nil {
                            MoneyTile(label: Self.line("collected"), cents: r.collectedCents)
                            MoneyTile(label: Self.line("refunded"), cents: r.refundedCents)
                            MoneyTile(label: r.feeLabel ?? fees, cents: r.platformFeesCents)
                            MoneyTile(label: Self.line("net"), cents: r.netCents)
                        } else {
                            MoneyTile(label: Self.line("collected"), cents: m.collectedCents)
                            MoneyTile(label: Self.line("refunded"), cents: m.refundedCents)
                            MoneyTile(label: m.feeLabel ?? fees, cents: m.feesCents)
                            MoneyTile(label: Self.line("net"), cents: m.collectedCents - m.refundedCents - m.feesCents)
                        }
                    }
                    .padding(.vertical, 4)
                } footer: {
                    Text("\(month.map(VamoFormat.monthLabel) ?? Self.line("last30Days")). \(Labels.shared.moneyCopy("cardProcessing"))")
                }
                if let month { monthSection(month, r, reload) }
                if let checks = m.claimChecks, !checks.rows.isEmpty {
                    Section(checks.title) {
                        ForEach(checks.rows) { row in ClaimCheckRow(row: row, reload: reload) }
                    }
                }
                if let claims = m.claims, !claims.rows.isEmpty {
                    Section(claims.title) {
                        ForEach(claims.rows) { row in ClaimRow(row: row, reload: reload) }
                    }
                }
                if !m.toRefund.isEmpty {
                    Section {
                        ForEach(m.toRefund) { r in ToRefundRow(item: r, reload: reload) }
                    } header: {
                        Text(Labels.shared.pay("toRefundTitle"))
                    } footer: {
                        Text(Labels.shared.pay("toRefundHelp"))
                    }
                }
                Section {
                    if m.owed.isEmpty && (m.owedEvents ?? []).isEmpty { Text(Labels.shared.moneyCopy("allPaid")).font(.subheadline).foregroundStyle(.secondary) }
                    ForEach(m.owed) { o in OwedRow(owed: o, timeZone: tz, reload: reload) }
                    ForEach(m.owedEvents ?? []) { o in OwedEventRow(owed: o, timeZone: tz, reload: reload) }
                } header: {
                    Text(m.notPaidTitle)
                } footer: {
                    Text(Labels.shared.moneyCopy("notPaidHelp"))
                }
                if let coming = m.comingUp, !coming.rows.isEmpty {
                    Section(coming.title) {
                        ForEach(coming.rows) { row in ComingUpRow(row: row, timeZone: tz, reload: reload) }
                    }
                }
                if month == nil {
                    if let rows = m.rows {
                        Section(Self.line("last30Days")) {
                            if rows.isEmpty { Text("No money moved in the last 30 days.").font(.subheadline).foregroundStyle(.secondary) }
                            ForEach(rows) { row in MoneyRowLine(row: row, timeZone: tz, reload: reload) }
                        }
                    } else {
                        Section("Recent payments") { PaymentRows(payments: m.recent, timeZone: tz, side: .coach) { $0.payerName ?? "" } }
                    }
                }
                if !data.sold.isEmpty {
                    Section("Packages sold") {
                        ForEach(data.sold) { p in Text("\(p.name) · \(p.creditsTotal - p.creditsUsed) of \(p.creditsTotal) credits left").font(.subheadline) }
                    }
                }
            }
            .refreshable { await reload() }
        }
        .id(month)
        .sheet(item: $csv) { ActivitySheet(items: [$0.url]).ignoresSafeArea() }
    }

    private func monthSection(_ month: String, _ r: MoneyMonth, _ reload: @escaping @MainActor () async -> Void) -> some View {
        Section {
            if r.rows.isEmpty { Text("No money moved this month.").font(.subheadline).foregroundStyle(.secondary) }
            ForEach(r.rows) { row in MoneyRowLine(row: row, timeZone: r.timezone, reload: reload) }
        } header: {
            HStack {
                Text(VamoFormat.monthLabel(month))
                Spacer()
                Button(exporting ? "…" : Self.line("downloadCsv")) { export(month) }
                    .textCase(nil).disabled(exporting)
                    .accessibilityIdentifier("money.export")
            }
        } footer: {
            Text(r.monthText ?? "\(r.sessionsCount) \(Self.line("sessions").lowercased())"
                 + (r.eventDaysCount > 0 ? " · \(r.eventDaysCount) \(Self.line("eventDays").lowercased())" : "")
                 + (r.disputedCents != 0 ? " · \(Self.line("disputed")) \(VamoFormat.money(r.disputedCents))" : "")
                 + (r.paidOutsideCents != 0 ? " · \(Self.line("paidOutside")) \(VamoFormat.money(r.paidOutsideCents))" : "")
                 + (r.processingFeesCents != 0 ? " · \(Labels.shared.fee("paidByPlayers")) \(VamoFormat.money(r.processingFeesCents))" : ""))
                .accessibilityIdentifier("money.monthSummary")
        }
    }

    static func typeSuffix(_ type: String) -> String {
        switch type {
        case "refund": " · given back"
        case "dispute": " · disputed with their bank"
        case "paid_outside": " · paid by cash, Venmo or Zelle"
        default: ""
        }
    }

    private func load() async throws(APIError) -> Data {
        let api = session.api
        let settings = try await api.run(.providerSettings)
        let current = VamoFormat.currentMonth(timeZone: settings.timezone)
        return Data(money: try await api.run(.moneySummary, MoneyInput()), settings: settings, plan: try await api.run(.planGet),
                    sold: try await api.run(.creditsSold), report: try await api.run(.moneyMonth, MonthInput(month: month ?? current)), currentMonth: current)
    }

    private func export(_ month: String) {
        exporting = true
        Task {
            defer { exporting = false }
            guard let file = await perform(session, toasts, { () async throws(APIError) in try await session.api.run(.moneyMonthCsv, MonthInput(month: month)) }) else { return }
            if let url = writeShareFile(file) { csv = SharedFile(url: url) }
        }
    }

    private func percent(_ bps: Int) -> String {
        let value = Double(bps) / 100
        return value == value.rounded() ? String(Int(value)) : String(value)
    }
}

struct MoneyTile: View {
    let label: String
    let cents: Int

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(label).font(.caption).foregroundStyle(.secondary)
            Text(VamoFormat.money(cents)).font(.title3.bold()).lineLimit(1).minimumScaleFactor(0.6)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(12)
        .background(Color(.tertiarySystemFill), in: RoundedRectangle(cornerRadius: 12))
        .accessibilityElement(children: .combine)
    }
}

struct ClaimCheckRow: View {
    let row: MoneySummary.ClaimChecks.Row
    let reload: @MainActor () async -> Void
    @Environment(SessionStore.self) private var session
    @Environment(Toasts.self) private var toasts
    @State private var busy = false

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(row.text).font(.subheadline).accessibilityIdentifier("money.claimCheck")
            HStack {
                Button(row.yesLabel) { answer(true) }.accessibilityIdentifier("claimCheck.yes")
                Button(row.noLabel) { answer(false) }.accessibilityIdentifier("claimCheck.no")
            }
            .buttonStyle(.bordered).controlSize(.large).disabled(busy)
        }
    }

    private func answer(_ got: Bool) {
        busy = true
        Task {
            defer { busy = false }
            let id = row.id
            if let result = await perform(session, toasts, { () async throws(APIError) in try await session.api.run(.moneyClaimAnswer, ClaimAnswerInput(checkId: id, got: got)) }) {
                toasts.success(result.message)
                await reload()
            }
        }
    }
}

private struct ClaimRow: View {
    let row: MoneySummary.Claims.Row
    let reload: @MainActor () async -> Void
    @Environment(SessionStore.self) private var session
    @Environment(Toasts.self) private var toasts

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            let link = StudentNameLink(name: row.whoText, playerId: row.playerId, student: row.student)
            if let link { link }
            let what = Text((link == nil ? "\(row.whoText) · " : "") + "\(row.title) · \(row.whenText)").font(.subheadline)
            if let target { RowLink(to: target) { what }.accessibilityIdentifier("money.claim.open") } else { what }
            Text(row.text).font(.caption).foregroundStyle(.secondary).accessibilityIdentifier("money.sentClaim")
            HStack {
                Text(VamoFormat.money(row.amountCents)).fontWeight(.medium)
                RowActionBar(actions: actions)
            }
        }
    }

    private var target: AppLink? {
        if let id = row.sessionId { return .manageSession(id: id) }
        if let id = row.eventId { return .manageEvent(id: id, tab: "signups") }
        return nil
    }

    private var actions: [RowAction] {
        let api = session.api
        var list: [RowAction] = []
        if let confirm = row.markPaidConfirm {
            list.append(.markPaid(confirm, label: row.markPaidLabel ?? Labels.shared.markPaidCopy("gotIt", fallback: "Got it"), methods: row.markPaidMethods, preferred: row.markPaidMethod) { method in
                if let id = row.orderId {
                    if let result = await perform(session, toasts, { () async throws(APIError) in try await api.run(.ordersMarkPaid, OrderMarkPaidInput(orderId: id, method: method)) }) {
                        toasts.success(result.message ?? Labels.shared.markPaidCopy("done", fallback: "Marked paid"))
                    }
                } else if let id = row.bookingId {
                    if let result = await perform(session, toasts, { () async throws(APIError) in try await api.run(.bookingsMarkPaid, MarkPaidInput(bookingId: id, method: method)) }) {
                        toasts.markedPaid(result, session: session) { () async throws(APIError) in try await api.run(.bookingsUnmarkPaid, BookingInput(bookingId: id)) }
                    }
                } else if let id = row.registrationId {
                    if let result = await perform(session, toasts, { () async throws(APIError) in try await api.run(.eventsMarkPaid, MarkPaidInput(registrationId: id, method: method)) }) {
                        toasts.markedPaid(result, session: session) { () async throws(APIError) in try await api.run(.eventsUnmarkPaid, RegistrationIdInput(registrationId: id)) }
                    }
                }
                await reload()
            })
        }
        let notYet = row.notReceivedLabel ?? Labels.shared.markPaidCopy("notYet", fallback: Labels.shared.pay("notReceivedButton"))
        list.append(RowAction(id: "notReceived", label: notYet,
                              confirm: .init(title: Labels.shared.pay("notReceivedConfirm", ["player": row.playerName]), yes: notYet)) {
            if let id = row.orderId {
                if let result = await perform(session, toasts, { () async throws(APIError) in try await api.run(.ordersNotReceived, OrderIdInput(orderId: id)) }) {
                    if let message = result.message { toasts.success(message) }
                }
            } else if let id = row.bookingId {
                if let result = await perform(session, toasts, { () async throws(APIError) in try await api.run(.bookingsNotReceived, BookingInput(bookingId: id)) }) {
                    if let message = result.message { toasts.success(message) }
                }
            } else if let id = row.registrationId {
                if let result = await perform(session, toasts, { () async throws(APIError) in try await api.run(.eventsNotReceived, RegistrationIdInput(registrationId: id)) }) {
                    if let message = result.message { toasts.success(message) }
                }
            }
            await reload()
        })
        return list
    }
}

private struct ComingUpRow: View {
    let row: MoneySummary.ComingUp.Row
    let timeZone: String
    let reload: @MainActor () async -> Void
    @Environment(SessionStore.self) private var session
    @Environment(Toasts.self) private var toasts

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            let link = StudentNameLink(name: row.whoText, playerId: row.playerId, student: row.student)
            if let link { link }
            RowLink(to: .manageSession(id: row.sessionId)) {
                Text((link == nil ? "\(row.whoText) · " : "") + "\(row.sessionTitle) · \(VamoFormat.dateTime(row.startsAt, timeZone: timeZone))"
                     + (row.methodText.map { " · \($0)" } ?? row.payMethod.map { $0 == "card" ? "" : " · \(Labels.shared.payMethod($0))" } ?? ""))
            }
            HStack {
                Text(VamoFormat.money(row.amountCents)).fontWeight(.medium)
                if row.actions?.markPaid == true || (row.actions == nil && row.markPaidConfirm != nil) {
                    RowActionBar(actions: [.markPaid(row.markPaidConfirm ?? "Mark \(row.whoText) paid?", label: row.markPaidLabel, methods: row.markPaidMethods, preferred: row.markPaidMethod) { method in await markPaid(method) }])
                }
            }
        }
        .font(.subheadline)
    }

    private func markPaid(_ method: PayMethod) async {
        let api = session.api
        let id = row.bookingId
        if let result = await perform(session, toasts, { () async throws(APIError) in try await api.run(.bookingsMarkPaid, MarkPaidInput(bookingId: id, method: method)) }) {
            toasts.markedPaid(result, session: session) { () async throws(APIError) in try await api.run(.bookingsUnmarkPaid, BookingInput(bookingId: id)) }
            await reload()
        }
    }
}

private struct OwedRow: View {
    let owed: MoneySummary.Owed
    let timeZone: String
    let reload: @MainActor () async -> Void
    @Environment(SessionStore.self) private var session
    @Environment(Toasts.self) private var toasts
    @State private var sending = false
    @State private var choosing = false

    var body: some View {
        let o = owed
        VStack(alignment: .leading, spacing: 6) {
            let link = StudentNameLink(name: o.whoText ?? o.playerName, playerId: o.playerId, student: o.student)
            if let link { link }
            RowLink(to: .manageSession(id: o.sessionId)) {
                Text((link == nil ? "\(o.whoText ?? o.playerName) · " : "") + "\(o.sessionTitle) · \(VamoFormat.dateTime(o.startsAt, timeZone: timeZone))"
                     + (o.paymentStatus == "failed" ? " · " + Labels.shared.markPaidCopy("cardFailed", fallback: "Card didn’t go through") : o.payMethod.map { $0 == "card" ? "" : " · \(Labels.shared.payMethod($0))" } ?? "")
                     + (o.remindedText == nil ? o.lastRemindedAt.map { " · reminded \(VamoFormat.dateTime($0, timeZone: timeZone))" } ?? "" : ""))
            }
            .accessibilityIdentifier("money.owed.lesson")
            SentClaimLine(claim: o.sentClaim, timeZone: timeZone, id: "money.sentClaim")
            ActionRow {
                if o.amountCents > 0 { Text(VamoFormat.money(o.amountCents)).fontWeight(.medium) }
                let canRemind = o.canRemind == true
                if o.actions.markPaid, !(o.markPaidMethods ?? []).isEmpty {
                    Button(o.markPaidLabel ?? "Mark paid") { choosing = true }.buttonStyle(.bordered).controlSize(.large).disabled(sending).accessibilityIdentifier("money.markPaid")
                        .alert(o.markPaidConfirm ?? "Mark \(o.playerName) paid?", isPresented: $choosing) {
                            ForEach(o.markPaidMethods ?? [], id: \.self) { method in Button(Labels.shared.payMethod(method)) { markPaid(method) }.keyboardShortcut(method == o.markPaidMethod ? .defaultAction : nil) }
                            Button("Cancel", role: .cancel) {}
                        }
                }
                if o.actions.notReceived {
                    NotReceivedButton(player: o.playerName, label: o.notReceivedLabel) {
                        if let result = await perform(session, toasts, { () async throws(APIError) in try await session.api.run(.bookingsNotReceived, BookingInput(bookingId: o.bookingId)) }) {
                            if let message = result.message { toasts.success(message) }
                            await reload()
                        }
                    }
                    .buttonStyle(.bordered).controlSize(.large)
                }
                if o.sentClaim == nil && (canRemind || o.remindedText != nil) {
                    Button(canRemind ? Labels.shared.paymentReminderCopy("sendReminder") : o.remindedText ?? "", action: send)
                        .buttonStyle(.bordered).controlSize(.large)
                        .disabled(!canRemind || sending)
                        .accessibilityIdentifier("money.remind")
                }
            }
        }
        .font(.subheadline)
    }

    private func markPaid(_ method: PayMethod) {
        sending = true
        Task {
            defer { sending = false }
            let api = session.api
            let id = owed.bookingId
            if let result = await perform(session, toasts, { () async throws(APIError) in try await api.run(.bookingsMarkPaid, MarkPaidInput(bookingId: id, method: method)) }) {
                toasts.markedPaid(result, session: session) { () async throws(APIError) in try await api.run(.bookingsUnmarkPaid, BookingInput(bookingId: id)) }
                await reload()
            }
        }
    }

    private func send() {
        sending = true
        Task {
            defer { sending = false }
            if await perform(session, toasts, { () async throws(APIError) in try await session.api.run(.moneyRemind, RemindInput(bookingId: owed.bookingId)) }) != nil {
                toasts.success("Reminder sent")
                await reload()
            }
        }
    }
}

private struct OwedEventRow: View {
    let owed: MoneySummary.OwedRegistration
    let timeZone: String
    let reload: @MainActor () async -> Void
    @Environment(SessionStore.self) private var session
    @Environment(Toasts.self) private var toasts
    @State private var sending = false
    @State private var choosing = false

    var body: some View {
        let o = owed
        VStack(alignment: .leading, spacing: 6) {
            let link = StudentNameLink(name: o.whoText ?? o.playerName, playerId: o.playerId, student: o.student)
            if let link { link }
            RowLink(to: .manageEvent(id: o.eventId, tab: "signups")) {
                Text((link == nil ? "\(o.whoText ?? o.playerName) · " : "") + "\(o.eventTitle) · \(VamoFormat.eventDateRange(o.firstDay, o.firstDay))"
                     + (o.methodText.map { " · \($0)" } ?? "")
                     + (o.remindedText == nil ? o.lastRemindedAt.map { " · reminded \(VamoFormat.dateTime($0, timeZone: timeZone))" } ?? "" : ""))
            }
            .accessibilityIdentifier("money.owed.event")
            SentClaimLine(claim: o.sentClaim, timeZone: timeZone, id: "money.sentClaim")
            ActionRow {
                if o.amountCents > 0 { Text(VamoFormat.money(o.amountCents)).fontWeight(.medium) }
                if o.actions.markPaid, !(o.markPaidMethods ?? []).isEmpty {
                    Button(o.markPaidLabel ?? "Mark paid") { choosing = true }
                        .buttonStyle(.bordered).controlSize(.large).disabled(sending).accessibilityIdentifier("money.markPaid")
                        .alert(o.markPaidConfirm ?? "Mark \(o.playerName) paid?", isPresented: $choosing) {
                            ForEach(o.markPaidMethods ?? [], id: \.self) { method in
                                Button(Labels.shared.payMethod(method)) {
                                    sending = true
                                    Task {
                                        defer { sending = false }
                                        let api = session.api
                                        let id = o.registrationId
                                        if let result = await perform(session, toasts, { () async throws(APIError) in try await api.run(.eventsMarkPaid, MarkPaidInput(registrationId: id, method: method)) }) {
                                            toasts.markedPaid(result, session: session) { () async throws(APIError) in try await api.run(.eventsUnmarkPaid, RegistrationIdInput(registrationId: id)) }
                                            await reload()
                                        }
                                    }
                                }
                                .keyboardShortcut(method == o.markPaidMethod ? .defaultAction : nil)
                            }
                            Button("Cancel", role: .cancel) {}
                        }
                }
                if o.actions.notReceived {
                    NotReceivedButton(player: o.playerName, label: o.notReceivedLabel) {
                        if let result = await perform(session, toasts, { () async throws(APIError) in try await session.api.run(.eventsNotReceived, RegistrationIdInput(registrationId: o.registrationId)) }) {
                            if let message = result.message { toasts.success(message) }
                            await reload()
                        }
                    }
                    .buttonStyle(.bordered).controlSize(.large)
                }
                let canRemind = o.canRemind == true
                if o.sentClaim == nil && (canRemind || o.remindedText != nil) {
                    Button(canRemind ? Labels.shared.paymentReminderCopy("sendReminder") : o.remindedText ?? "") {
                        sending = true
                        Task {
                            defer { sending = false }
                            if await perform(session, toasts, { () async throws(APIError) in try await session.api.run(.moneyRemind, RemindInput(registrationId: o.registrationId)) }) != nil {
                                toasts.success("Reminder sent")
                                await reload()
                            }
                        }
                    }
                    .buttonStyle(.bordered).controlSize(.large).disabled(!canRemind || sending)
                }
            }
        }
        .font(.subheadline)
    }
}

struct PaymentRows: View {
    enum Side { case coach, player }

    let payments: [PaymentRecord]
    let timeZone: String
    let side: Side
    let who: (PaymentRecord) -> String

    var body: some View {
        if payments.isEmpty { Text("No payments yet.").font(.subheadline).foregroundStyle(.secondary) }
        ForEach(payments) { p in
            let refunded = p.refundedCents + p.processingFeeRefundedCents
            HStack(alignment: .top) {
                VStack(alignment: .leading, spacing: 2) {
                    Text("\(who(p)) · \(Labels.shared.paymentPurpose(p.purpose)) · \(VamoFormat.dateTime(p.createdAt, timeZone: timeZone))"
                         + (p.status == "failed" ? " · " + Labels.shared.markPaidCopy("cardFailed", fallback: "Card didn’t go through") : refunded > 0 ? " · \(VamoFormat.money(refunded)) given back" : "")
                         + (p.status == "disputed" ? " · disputed with their bank" : ""))
                    if p.processingFeeCents > 0 {
                        Text(side == .player
                             ? "\(Labels.shared.fee("price")) \(VamoFormat.money(p.amountCents)) + \(Labels.shared.fee("processingFee").lowercased()) \(VamoFormat.money(p.processingFeeCents))"
                             : Labels.shared.feeLine(p.processingFeeCents) + " (paid by the player)")
                            .font(.caption).foregroundStyle(.secondary)
                    }
                }
                Spacer()
                Text(VamoFormat.money(side == .player ? p.totalCents : p.amountCents)).fontWeight(.medium)
            }
            .font(.subheadline)
        }
    }
}

private struct ToRefundRow: View {
    let item: MoneySummary.ToRefund
    let reload: @MainActor () async -> Void
    @Environment(SessionStore.self) private var session
    @Environment(Toasts.self) private var toasts

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            if let link = StudentNameLink(name: item.playerName, playerId: item.playerId, student: item.student) {
                link
                Text(item.title).font(.subheadline)
            } else {
                Text("\(item.title) · \(item.playerName)").font(.subheadline.weight(.medium))
            }
            if let reason = item.reasonText {
                Text(reason).font(.caption).foregroundStyle(.secondary)
            } else if !item.reasons.isEmpty {
                Text(item.reasons.joined(separator: " · ")).font(.caption).foregroundStyle(.secondary)
            }
            HStack {
                Text("\(VamoFormat.money(item.amountCents)) · \(Labels.shared.payMethod(item.method))").font(.subheadline)
                Spacer()
                RefundSentButton(confirm: item.confirm) { await send() }.buttonStyle(.bordered).controlSize(.large)
            }
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("toRefund.\(item.playerName)")
    }

    private func send() async -> Bool {
        let done = await perform(session, toasts, { () async throws(APIError) in
            if let id = item.bookingId { _ = try await session.api.run(.bookingsRefundSent, BookingInput(bookingId: id)) }
            else if let id = item.registrationId { _ = try await session.api.run(.eventsRefundSent, RegistrationIdInput(registrationId: id)) }
        }) != nil
        if done { toasts.success(Labels.shared.pay("refundSentButton")); await reload() }
        return done
    }
}

private struct ActionRow<Content: View>: View {
    @ViewBuilder let content: () -> Content

    var body: some View {
        ViewThatFits(in: .horizontal) {
            HStack(spacing: 12) { Group { content() }.lineLimit(1).fixedSize() }
            VStack(alignment: .leading, spacing: 12) { Group { content() }.lineLimit(1).fixedSize() }
        }
        .padding(.top, 10)
    }
}

private struct MoneyRowLine: View {
    let row: MoneyRow
    let timeZone: String
    var reload: (@MainActor () async -> Void)? = nil
    @Environment(SessionStore.self) private var session
    @Environment(Toasts.self) private var toasts

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            line
            if let fix = row.fix, let reload { RowActionBar(actions: paidFixActions(fix, session: session, toasts: toasts, reload: reload)) }
        }
    }

    private var line: some View {
        let link = StudentNameLink(name: row.whoText ?? row.payerName, playerId: row.playerId, student: row.student)
        return VStack(alignment: .leading, spacing: 2) {
            if let link { link } else { Text(row.whoText ?? row.payerName).font(.subheadline.weight(.medium)).frame(minHeight: 44, alignment: .leading) }
            lineText(named: false)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private func lineText(named: Bool) -> some View {
        HStack(alignment: .top) {
            Text("\(VamoFormat.dateTimeNoWeekday(row.at, timeZone: timeZone)) · " + (named ? "\(row.whoText ?? row.payerName) · " : "") + "\(row.description)"
                 + (row.detail.map { " · \($0)" } ?? YouGetPaidList.typeSuffix(row.type)))
            Spacer()
            Text(VamoFormat.money(row.amountCents)).fontWeight(.medium)
                .foregroundStyle(row.type == "dispute" || row.type == "paid_outside" ? .secondary : .primary)
        }
        .font(.subheadline)
    }
}

struct StudentNameLink: View {
    let name: String
    let playerId: String

    init?(name: String, playerId: String?, student: Bool?) {
        guard student == true, let playerId else { return nil }
        self.name = name
        self.playerId = playerId
    }

    var body: some View {
        RowLink(to: .student(id: playerId)) {
            Text(name).font(.subheadline.weight(.medium)).foregroundStyle(.tint)
        }
        .accessibilityIdentifier("money.student")
    }
}

struct RowLink<Label: View>: View {
    let to: AppLink
    @ViewBuilder let label: () -> Label
    @Environment(Navigator.self) private var navigator

    var body: some View {
        Button { navigator.open(to, isProvider: true) } label: {
            label().frame(maxWidth: .infinity, minHeight: 44, alignment: .leading).contentShape(Rectangle())
        }
        .buttonStyle(.borderless)
        .foregroundStyle(.primary)
        .accessibilityAddTraits(.isLink)
    }
}
