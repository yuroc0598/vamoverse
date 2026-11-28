import SwiftUI
import VamoKit

struct MoneyScreen: View {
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
                    if !data.settings.chargesEnabled {
                        NavigationLink(value: AppLink.payouts(returned: false)) { Text("Connect payouts to take card payments →").font(.subheadline) }
                            .listRowBackground(Color.yellow.opacity(0.12))
                    }
                    Picker("Period", selection: $month) {
                        Text(Self.line("last30Days")).tag(String?.none)
                        ForEach(VamoFormat.months(from: data.currentMonth, backTo: r.firstMonth, limit: 120), id: \.self) {
                            Text(VamoFormat.monthLabel($0)).tag(Optional($0))
                        }
                    }
                    .accessibilityIdentifier("money.period")
                    let fees = data.plan.current == "pro" ? "Platform fees (Pro: none)" : "Platform fees (\(percent(data.plan.plans.free.feeBps))%)"
                    LazyVGrid(columns: Array(repeating: GridItem(.flexible()), count: typeSize.isAccessibilitySize ? 1 : 2), spacing: 12) {
                        if month != nil {
                            MoneyTile(label: Self.line("collected"), cents: r.collectedCents)
                            MoneyTile(label: Self.line("refunded"), cents: r.refundedCents)
                            MoneyTile(label: fees, cents: r.platformFeesCents)
                            MoneyTile(label: Self.line("net"), cents: r.netCents)
                        } else {
                            MoneyTile(label: Self.line("collected"), cents: m.collectedCents)
                            MoneyTile(label: Self.line("refunded"), cents: m.refundedCents)
                            MoneyTile(label: fees, cents: m.feesCents)
                            MoneyTile(label: Self.line("net"), cents: m.collectedCents - m.refundedCents - m.feesCents)
                        }
                    }
                    .padding(.vertical, 4)
                    if month == nil && m.refundedDirectCents > 0 {
                        Text("\(Self.line("refundedDirect")): \(VamoFormat.money(m.refundedDirectCents))").font(.subheadline).foregroundStyle(.secondary)
                            .accessibilityIdentifier("money.refundedDirect")
                    }
                } footer: {
                    Text("\(month.map(VamoFormat.monthLabel) ?? Self.line("last30Days")). \(Labels.shared.moneyCopy("cardProcessing"))")
                }
                if let month { monthSection(month, r) }
                Section {
                    if m.owed.isEmpty && (m.owedEvents ?? []).isEmpty { Text("Everyone’s paid up.").font(.subheadline).foregroundStyle(.secondary) }
                    ForEach(m.owed) { o in OwedRow(owed: o, timeZone: tz, reload: reload) }
                    ForEach(m.owedEvents ?? []) { o in OwedEventRow(owed: o, timeZone: tz, reload: reload) }
                } header: {
                    Text("Owed to you (\(VamoFormat.money(m.owedCents)))")
                } footer: {
                    Text("Mark cash, Venmo and Zelle payments as paid from the session or sign-up list. We remind people automatically the day after, then after 3 and 7 days.")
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
                Section("Recent payments") { PaymentRows(payments: m.recent, timeZone: tz, side: .coach) { $0.payerName ?? "" } }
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
        .navigationTitle("Money")
    }

    private func monthSection(_ month: String, _ r: MoneyMonth) -> some View {
        Section {
            if r.rows.isEmpty { Text("No money moved this month.").font(.subheadline).foregroundStyle(.secondary) }
            ForEach(r.rows) { row in
                HStack(alignment: .top) {
                    Text("\(VamoFormat.dateTimeNoWeekday(row.at, timeZone: r.timezone)) · \(row.payerName) · \(row.description)" + Self.typeSuffix(row.type))
                    Spacer()
                    Text(VamoFormat.money(row.amountCents)).fontWeight(.medium)
                        .foregroundStyle(row.type == "dispute" || row.type == "paid_outside" ? .secondary : .primary)
                }
                .font(.subheadline)
            }
        } header: {
            HStack {
                Text(VamoFormat.monthLabel(month))
                Spacer()
                Button(exporting ? "…" : Self.line("downloadCsv")) { export(month) }
                    .textCase(nil).disabled(exporting)
                    .accessibilityIdentifier("money.export")
            }
        } footer: {
            Text("\(r.sessionsCount) \(Self.line("sessions").lowercased())"
                 + (r.eventDaysCount > 0 ? " · \(r.eventDaysCount) \(Self.line("eventDays").lowercased())" : "")
                 + (r.disputedCents != 0 ? " · \(Self.line("disputed")) \(VamoFormat.money(r.disputedCents))" : "")
                 + (r.paidOutsideCents != 0 ? " · \(Self.line("paidOutside")) \(VamoFormat.money(r.paidOutsideCents))" : "")
                 + (r.processingFeesCents != 0 ? " · \(Labels.shared.fee("paidByPlayers")) \(VamoFormat.money(r.processingFeesCents))" : ""))
                .accessibilityIdentifier("money.monthSummary")
        }
    }

    private static func typeSuffix(_ type: String) -> String {
        switch type {
        case "refund": " · refund"
        case "dispute": " · disputed"
        case "paid_outside": " · paid outside the app"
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

private struct OwedRow: View {
    let owed: MoneySummary.Owed
    let timeZone: String
    let reload: @MainActor () async -> Void
    @Environment(SessionStore.self) private var session
    @Environment(Toasts.self) private var toasts
    @State private var sending = false

    var body: some View {
        let o = owed
        AdaptiveStack {
            NavigationLink(value: AppLink.manageSession(id: o.sessionId)) {
                Text("\(o.playerName) · \(o.sessionTitle) · \(VamoFormat.dateTime(o.startsAt, timeZone: timeZone))"
                     + (o.paymentStatus == "failed" ? " · card failed" : o.payMethod.map { $0 == "card" ? "" : " · \(Labels.shared.payMethod($0))" } ?? "")
                     + (o.lastRemindedAt.map { " · reminded \(VamoFormat.dateTime($0, timeZone: timeZone))" } ?? ""))
                    .frame(maxWidth: .infinity, alignment: .leading)
            }
            .buttonStyle(.plain)
            SentClaimLine(claim: o.sentClaim, timeZone: timeZone, id: "money.sentClaim")
            HStack(spacing: 8) {
                if o.amountCents > 0 { Text(VamoFormat.money(o.amountCents)).fontWeight(.medium) }
                let canRemind = o.canRemind == true
                if o.actions.markPaid {
                    Button("Mark paid") { markPaid() }.buttonStyle(.bordered).controlSize(.small).disabled(sending).accessibilityIdentifier("money.markPaid")
                }
                if o.actions.notReceived {
                    NotReceivedButton(player: o.playerName) {
                        let done = await perform(session, toasts, { () async throws(APIError) in try await session.api.run(.bookingsNotReceived, BookingInput(bookingId: o.bookingId)) }) != nil
                        if done { await reload() }
                        return done
                    }
                    .buttonStyle(.bordered).controlSize(.small)
                }
                if o.sentClaim == nil {
                    Button(Labels.shared.paymentReminderCopy(canRemind ? "sendReminder" : "remindedToday"), action: send)
                        .buttonStyle(.bordered).controlSize(.small)
                        .disabled(!canRemind || sending)
                        .accessibilityIdentifier("money.remind")
                }
            }
        }
        .font(.subheadline)
    }

    private func markPaid() {
        sending = true
        Task {
            defer { sending = false }
            if await perform(session, toasts, { () async throws(APIError) in _ = try await session.api.run(.bookingsMarkPaid, BookingInput(bookingId: owed.bookingId)) }) != nil {
                toasts.success("Marked paid")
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

    var body: some View {
        let o = owed
        AdaptiveStack {
            NavigationLink(value: AppLink.manageEvent(id: o.eventId, tab: "signups")) {
                Text("\(o.playerName) · \(o.eventTitle) · \(VamoFormat.eventDateRange(o.firstDay, o.firstDay))"
                     + (o.lastRemindedAt.map { " · reminded \(VamoFormat.dateTime($0, timeZone: timeZone))" } ?? ""))
                    .frame(maxWidth: .infinity, alignment: .leading)
            }
            .buttonStyle(.plain)
            SentClaimLine(claim: o.sentClaim, timeZone: timeZone, id: "money.sentClaim")
            HStack(spacing: 8) {
                if o.amountCents > 0 { Text(VamoFormat.money(o.amountCents)).fontWeight(.medium) }
                if o.actions.markPaid {
                    Button("Mark paid") {
                        sending = true
                        Task {
                            defer { sending = false }
                            if await perform(session, toasts, { () async throws(APIError) in _ = try await session.api.run(.eventsMarkPaid, RegistrationIdInput(registrationId: o.registrationId)) }) != nil {
                                toasts.success("Marked paid")
                                await reload()
                            }
                        }
                    }
                    .buttonStyle(.bordered).controlSize(.small).disabled(sending).accessibilityIdentifier("money.markPaid")
                }
                if o.actions.notReceived {
                    NotReceivedButton(player: o.playerName) {
                        let done = await perform(session, toasts, { () async throws(APIError) in try await session.api.run(.eventsNotReceived, RegistrationIdInput(registrationId: o.registrationId)) }) != nil
                        if done { await reload() }
                        return done
                    }
                    .buttonStyle(.bordered).controlSize(.small)
                }
                let canRemind = o.canRemind == true
                if o.sentClaim == nil {
                    Button(Labels.shared.paymentReminderCopy(canRemind ? "sendReminder" : "remindedToday")) {
                        sending = true
                        Task {
                            defer { sending = false }
                            if await perform(session, toasts, { () async throws(APIError) in try await session.api.run(.moneyRemind, RemindInput(registrationId: o.registrationId)) }) != nil {
                                toasts.success("Reminder sent")
                                await reload()
                            }
                        }
                    }
                    .buttonStyle(.bordered).controlSize(.small).disabled(!canRemind || sending)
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
                         + (p.status == "failed" ? " · failed" : refunded > 0 ? " · refunded \(VamoFormat.money(refunded))" : "")
                         + (p.status == "disputed" ? " · disputed" : ""))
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
            Text("\(item.title) · \(item.playerName)").font(.subheadline.weight(.medium))
            if !item.reasons.isEmpty { Text(item.reasons.joined(separator: " · ")).font(.caption).foregroundStyle(.secondary) }
            HStack {
                Text("\(VamoFormat.money(item.amountCents)) · \(Labels.shared.payMethod(item.method))").font(.subheadline)
                Spacer()
                RefundSentButton(confirm: item.confirm) { await send() }.buttonStyle(.bordered).controlSize(.small)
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
