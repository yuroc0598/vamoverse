import SwiftUI
import VamoKit

struct MoneyScreen: View {
    var isProvider = true
    var month: String?
    var host: MoneyHost = .money(month: nil)
    var focusRef: String?
    @Environment(SessionStore.self) private var session
    @Environment(Navigator.self) private var navigator

    init(isProvider: Bool = true, month: String? = nil, host: MoneyHost = .money(month: nil), focusRef: String? = nil) {
        self.isProvider = isProvider
        self.focusRef = focusRef
        self.month = month
        self.host = host
    }

    private var showsLedger: Bool {
        if host == .payments { return false }
        if month != nil, isProvider { return false }
        return true
    }

    var body: some View {
        EPPageScreen(title: nil, header: {
            EPPageHeader(title: Labels.shared.moneyPage("title", fallback: "Money"), back: { navigator.pop() })
        }) {
            Group {
                if host == .payments {
                    YouPayList()
                } else if let month, isProvider {
                    YouGetPaidList(month: month == "" ? nil : month)
                } else {
                    MoneyLedgerScreen(entryHost: isProvider ? host : nil, focusRef: focusRef)
                        .id(session.signInGeneration)
                }
            }
            .safeAreaInset(edge: .top, spacing: 0) {
                if isProvider, !showsLedger { HowIGetPaidEntry(host: host) }
            }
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
                    if let notice = navigator.coachNav?.moneyNotice {
                        NavigationLink(value: AppLink.payouts(returned: false)) { Text(notice).font(.subheadline) }
                            .listRowBackground(SagePaint.highlightFill)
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
                } footer: { SageCopy {
                    Text("\(month.map(VamoFormat.monthLabel) ?? Self.line("last30Days")). \(Labels.shared.moneyCopy("cardProcessing"))")
                } }
                if let month { monthSection(month, r) }
                if month == nil {
                    if let rows = m.rows {
                        Section {
                            if rows.isEmpty { Text("No money moved in the last 30 days.").font(.subheadline).foregroundStyle(SagePaint.secondaryText) }
                            ForEach(rows) { row in MoneyRowLine(row: row, timeZone: tz) }
                        } header: { SageHeader(Self.line("last30Days")) } footer: { SageCopy {
                            Text(Self.last30Footer(rows: rows.count, paidOutsideCents: m.paidOutsideCents))
                                .accessibilityIdentifier("money.recentSummary")
                        } }
                    } else {
                        Section(header: SageHeader("Recent payments")) { PaymentRows(payments: m.recent, timeZone: tz, side: .coach) { $0.payerName ?? "" } }
                    }
                }
                if !data.sold.isEmpty {
                    Section(header: SageHeader("Packages sold")) {
                        ForEach(data.sold) { p in Text("\(p.name) · \(p.creditsTotal - p.creditsUsed) of \(p.creditsTotal) credits left").font(.subheadline) }
                    }
                }
            }
            .refreshable { await reload() }
        }
        .id(month)
        .sheet(item: $csv) { ActivitySheet(items: [$0.url]).ignoresSafeArea() }
    }

    private func monthSection(_ month: String, _ r: MoneyMonth) -> some View {
        Section {
            if r.rows.isEmpty { Text("No money moved this month.").font(.subheadline).foregroundStyle(SagePaint.secondaryText) }
            ForEach(r.rows) { row in MoneyRowLine(row: row, timeZone: r.timezone) }
        } header: { SageCopy {
            HStack {
                Text(VamoFormat.monthLabel(month))
                Spacer()
                Button(exporting ? "…" : Self.line("downloadCsv")) { export(month) }
                    .textCase(nil).disabled(exporting)
                    .accessibilityIdentifier("money.export")
            }
        } } footer: { SageCopy {
            Text(Self.monthFooter(r))
                .accessibilityIdentifier("money.monthSummary")
        } }
    }

    static func monthFooter(_ r: MoneyMonth) -> String {
        var s = r.monthText ?? "\(r.sessionsCount) \(Self.line("sessions").lowercased())"
        s += " · \(r.rows.count) \(r.rows.count == 1 ? "row" : "rows") · refunds included"
        if r.monthText == nil {
            if r.eventDaysCount > 0 { s += " · \(r.eventDaysCount) \(Self.line("eventDays").lowercased())" }
            if r.disputedCents != 0 { s += " · \(Self.line("disputed")) \(VamoFormat.money(r.disputedCents))" }
            if r.paidOutsideCents != 0 { s += " · \(Self.line("paidOutside")) \(VamoFormat.money(r.paidOutsideCents))" }
            if r.processingFeesCents != 0 { s += " · \(Labels.shared.fee("paidByPlayers")) \(VamoFormat.money(r.processingFeesCents))" }
        } else {
            if r.disputedCents != 0 { s += " · \(Self.line("disputed")) \(VamoFormat.money(r.disputedCents))" }
            if r.processingFeesCents != 0 { s += " · \(Labels.shared.fee("paidByPlayers")) \(VamoFormat.money(r.processingFeesCents))" }
        }
        return s
    }

    static func last30Footer(rows: Int, paidOutsideCents: Int?) -> String {
        var s = ""
        if let cents = paidOutsideCents, cents != 0 { s += "\(Self.line("paidOutside")) \(VamoFormat.money(cents)) · " }
        return s + "\(rows) \(rows == 1 ? "row" : "rows") · refunds included"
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
        let settings = try await api.run(.getCoachSettings, NoInput())
        let current = VamoFormat.currentMonth(timeZone: settings.timezone)
        return Data(money: try await api.run(.getMoneySummary, MoneyInput()), settings: settings, plan: try await api.run(.getPlan, NoInput()),
                    sold: try await api.run(.listSoldCredits, NoInput()), report: try await api.run(.getMoneyMonth, MonthInput(month: month ?? current)), currentMonth: current)
    }

    private func export(_ month: String) {
        exporting = true
        Task {
            defer { exporting = false }
            guard let file = await perform(session, toasts, { () async throws(APIError) in try await session.api.run(.exportMoneyMonth, MonthInput(month: month)) }) else { return }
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
            Text(label).font(.caption).foregroundStyle(SagePaint.secondaryText)
            Text(VamoFormat.money(cents)).font(.title3.bold()).lineLimit(1).minimumScaleFactor(0.6)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(12)
        .background(SagePaint.fill, in: RoundedRectangle(cornerRadius: 12))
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
            Button(row.yesLabel) { answer() }
                .accessibilityIdentifier("claimCheck.yes")
                .buttonStyle(.bordered).controlSize(.large).disabled(busy)
        }
    }

    private func answer() {
        busy = true
        Task {
            defer { busy = false }
            let id = row.id
            if let result = await perform(session, toasts, { () async throws(APIError) in try await session.api.run(.answerPaymentCheck, ClaimAnswerInput(checkId: id, got: true)) }) {
                toasts.success(result.message)
                await reload()
            }
        }
    }
}

struct PaymentRows: View {
    enum Side { case coach, player }

    let payments: [PaymentRecord]
    let timeZone: String
    let side: Side
    let who: (PaymentRecord) -> String

    var body: some View {
        if payments.isEmpty { Text("No payments yet.").font(.subheadline).foregroundStyle(SagePaint.secondaryText) }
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
                            .font(.caption).foregroundStyle(SagePaint.secondaryText)
                    }
                }
                Spacer()
                Text(VamoFormat.money(side == .player ? p.totalCents : p.amountCents)).fontWeight(.medium)
            }
            .font(.subheadline)
        }
    }
}

private struct MoneyRowLine: View {
    let row: MoneyRow
    let timeZone: String

    var body: some View {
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

}
