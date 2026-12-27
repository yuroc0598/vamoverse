import SwiftUI
import VamoKit

struct MoneyLedgerScreen: View {
    var entryHost: MoneyHost?
    var focusRef: String? = nil
    @Environment(SessionStore.self) private var session
    @Environment(\.scenePhase) private var scenePhase
    @State private var selection = MoneyLedgerSegment.pending
    @State private var segmentChosen = false
    @State private var ledger = MoneyLedgerRead()
    @State private var credits: [PackagePurchase]?
    @State private var checks: MoneySummary.ClaimChecks?
    @State private var claimsRequest = 0
    @State private var detail: MoneyPaymentDetailID?
    @State private var focused = false
    @State private var highlightId: String?

    var body: some View {
        let status = ledger.status(selection)
        let snapshot = ledger.snapshot
        let hasRows = selection == .pending ? !(snapshot?.pending.isEmpty ?? true) : !(snapshot?.completed.isEmpty ?? true)
        EPScreen(controls: {
            if let totals = ledger.totals(selection) {
                MoneyTotalsStrip(segment: selection, totals: totals, prepaidLeft: prepaidTotal, isProvider: session.account?.isProvider ?? false)
            }
            MoneySegmentBar(selection: Binding(get: { selection }, set: { segmentChosen = true; selection = $0 }))
        }, content: {
            ScrollViewReader { proxy in
                List {
                if let entryHost {
                    HowIGetPaidEntry(host: entryHost, embedded: true).epRow()
                }
                if let checks {
                    let standalone = checks.rows.filter { $0.sharedOrder != true }
                    if !standalone.isEmpty {
                        Section {
                            ForEach(standalone) { row in MoneyScreen.ClaimCheckRow(row: row, reload: refresh).epRow() }
                        } header: { SageCopy {
                            Text(checks.title).epText(.secondary)
                        } }
                    }
                }
                if status != .loaded {
                    Section {
                        statusRow(status).epRow()
                        if status == .loading && !hasRows {
                            ForEach(0..<3) { _ in loadingRow.epRow() }
                        }
                    }
                }
                if let snapshot {
                    if selection == .pending {
                        ForEach(snapshot.pending) { row in
                            MoneyLedgerRowView(row: row, isPending: true, reload: refresh, open: { _ in detail = MoneyPaymentDetailID(row) }, highlighted: highlightId == row.id, creditsLeft: prepaidByPurchase[row.ref]).epRow().id(row.id)
                        }
                    } else {
                        ForEach(snapshot.completed) { month in
                            Section {
                                ForEach(month.rows) { row in
                                    MoneyLedgerRowView(row: row, isPending: false, reload: refresh, open: { _ in detail = MoneyPaymentDetailID(row) }, highlighted: highlightId == row.id, creditsLeft: prepaidByPurchase[row.ref]).epRow().id(row.id)
                                }
                            }
                        }
                        if entryHost != nil, let last = snapshot.completed.first {
                            Section {
                                NavigationLink(value: AppLink.money(month: last.month)) {
                                    Text("Month by month").font(.subheadline).epText(.secondary)
                                }.epRow()
                            }
                        }
                        if ledger.canLoadOlder, let before = snapshot.nextBefore {
                            Color.clear.frame(height: 1)
                                .accessibilityHidden(true)
                                .onAppear { Task { await read(before: before) } }
                        }
                    }
                }
            }
                .refreshable { await refresh() }
                .task { await refresh(); focusRow(proxy: proxy) }
                }
            })
        .navigationDestination(item: $detail) { selected in
            MoneyPaymentDetailScreen(row: ledger.snapshot.flatMap { MoneyLedger.shownRow($0, id: selected.id, ref: selected.ref, refund: selected.refund) }, reload: refresh)
        }
        .onChange(of: scenePhase) { _, phase in
            if phase == .active, ledger.snapshot != nil { Task { await refresh() } }
        }
    }

    private func focusRow(proxy: ScrollViewProxy) {
        guard !focused, let ref = focusRef, !ref.isEmpty, let snapshot = ledger.snapshot else { return }
        focused = true
        let pendingId = snapshot.pending.first { $0.ref == ref }?.id
        let completedId = pendingId == nil ? snapshot.completed.lazy.flatMap(\.rows).first { $0.ref == ref }?.id : nil
        guard let id = pendingId ?? completedId else { return }
        if completedId != nil { segmentChosen = true; selection = .completed }
        highlightId = id
        Task {
            try? await Task.sleep(nanoseconds: 350_000_000)
            proxy.scrollTo(id, anchor: .center)
        }
    }

    private func statusRow(_ status: MoneyLedgerRead.Status) -> some View {
        let message: String = switch status {
        case .loading: "Loading payments…"
        case .failed: "Couldn’t load payments."
        case .incomplete: "Some payments aren’t shown yet."
        case .empty: selection.empty
        case .loaded: ""
        }
        return VStack(alignment: .leading, spacing: 4) {
            Text(message)
                .font(.subheadline)
                .epText(.secondary)
                .accessibilityIdentifier("money.readStatus")
            if status == .failed || status == .incomplete {
                Button("Try again") {
                    let before = ledger.retryBefore(selection)
                    Task {
                        if let before { await read(before: before) }
                        else { await refresh() }
                    }
                }
                .frame(minHeight: 44)
                .accessibilityIdentifier("money.retry")
            }
        }
    }

    private var loadingRow: some View {
        VStack(alignment: .leading, spacing: 8) {
            Capsule().frame(width: 150, height: 9)
            Capsule().frame(width: 95, height: 9)
        }
        .padding(.vertical, 8)
        .foregroundStyle(Color(ep: EmeraldPearl.line))
        .accessibilityHidden(true)
    }

    @MainActor
    private func refresh() async {
        async let claims: Void = readClaimChecks()
        async let owned: Void = readCredits()
        await read()
        await claims
        await owned
    }

    private var prepaidTotal: Int? {
        guard let credits else { return nil }
        let left = credits.filter(\.isUsable).reduce(0) { $0 + $1.creditsLeft }
        return left > 0 ? left : nil
    }

    private var prepaidByPurchase: [String: Int] {
        guard let credits else { return [:] }
        return Dictionary(uniqueKeysWithValues: credits.filter(\.isUsable).map { ($0.id, $0.creditsLeft) })
    }

    @MainActor
    private func readCredits() async {
        guard session.account != nil else { return }
        let generation = session.signInGeneration
        let list: [PackagePurchase]? = try? await session.api.allPages(.listCredits, NoInput())
        guard generation == session.signInGeneration else { return }
        credits = list
    }

    @MainActor
    private func readClaimChecks() async {
        guard session.account?.isProvider == true else { return }
        claimsRequest += 1
        let request = claimsRequest
        let generation = session.signInGeneration
        let summary = try? await session.api.run(.getMoneySummary, MoneyInput())
        guard request == claimsRequest, generation == session.signInGeneration, let summary else { return }
        checks = summary.claimChecks
    }

    @MainActor
    private func read(before: String? = nil) async {
        guard let request = ledger.begin(before: before) else { return }
        let generation = session.signInGeneration
        let timezone = before == nil ? TimeZone.current.identifier : (ledger.snapshot?.timezone ?? TimeZone.current.identifier)
        do {
            let page = try await session.api.run(.listLedger, MoneyLedgerInput(timezone: timezone, before: before, messageRefs: true))
            guard generation == session.signInGeneration else { return }
            guard ledger.finish(request, before: before, page: page) else { return }
            if before == nil, ledger.snapshot != nil, !segmentChosen {
                let pendingStatus = ledger.status(.pending)
                if pendingStatus != .failed {
                    segmentChosen = true
                    if pendingStatus == .empty { selection = .completed }
                }
            }
        } catch {
            guard generation == session.signInGeneration, ledger.finish(request, before: before, page: nil) else { return }
            if !error.isSuperseded { session.handle(error) }
        }
    }
}

struct MoneyPaymentRouter: View {
    let ref: String
    let refund: Bool
    let isProvider: Bool
    @Environment(SessionStore.self) private var session

    var body: some View {
        Loaded(load: { () async throws(APIError) -> MoneyLedger? in
            try await session.api.run(.listLedger, MoneyLedgerInput(timezone: TimeZone.current.identifier, before: nil, messageRefs: true))
        }) { snapshot, reload in
            if let row = snapshot.flatMap({ MoneyLedger.detailRow($0, ref: ref, refund: refund) }) {
                MoneyPaymentDetailScreen(row: row, reload: reload)
            } else {
                MoneyLedgerScreen(entryHost: isProvider ? .money(month: nil) : nil, focusRef: ref)
            }
        }
    }
}

struct MoneySegmentBar: View {
    @Binding var selection: MoneyLedgerSegment

    var body: some View {
        EPSegmented(selection: $selection, options: [MoneyLedgerSegment.completed, .pending].map { ($0, $0.title) },
                    label: "Money", identifier: "money.segment", optionIdentifier: { "money.segment.\($0.rawValue)" })
    }
}

struct MoneyTotalsStrip: View {
    let segment: MoneyLedgerSegment
    let totals: MoneyTotals
    var prepaidLeft: Int? = nil
    var isProvider = false
    @ScaledMetric(relativeTo: .headline) private var amountSize = 17.0

    var body: some View {
        let labels = segment.totalLabels
        let hideReceive = !isProvider && totals.receiveCents == 0
        let prepaidCount = (segment == .completed && hideReceive) ? prepaidLeft : nil
        VStack(alignment: .leading, spacing: 2) {
            HStack(alignment: .top, spacing: 8) {
                if !hideReceive { cell(labels.receive, totals.receiveCents, income: true) }
                cell(payLabel, totals.payCents, income: false)
                if let prepaidCount, prepaidCount > 0 { countCell(prepaidCount) }
            }
            if segment == .completed, prepaidCount == nil, let prepaidLeft, prepaidLeft > 0 {
                Text("Prepaid lessons left · \(prepaidLeft)")
                    .font(.subheadline).epText(.primary)
                    .accessibilityIdentifier("money.prepaidLeft")
            }
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("money.totals")
    }

    private var payLabel: String {
        let labels = segment.totalLabels
        if segment == .completed && totals.refundedCents > 0 {
            return "\(labels.pay), incl. \(VamoFormat.money(totals.refundedCents)) refunded"
        } else if segment == .pending && totals.scheduledCents > 0 {
            return "\(labels.pay) · \(VamoFormat.money(totals.scheduledCents)) more is scheduled"
        } else {
            return labels.pay
        }
    }

    private func countCell(_ count: Int) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            Text("\(count)").font(.system(size: amountSize, weight: .bold).monospacedDigit()).epText(.primary)
            Text("Prepaid lessons left").font(.caption).epText(.secondary)
        }
        .environment(\.epSurface, .white)
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.horizontal, 12)
        .padding(.vertical, 8)
        .background(RoundedRectangle(cornerRadius: 10, style: .continuous).fill(EP.white))
        .overlay(RoundedRectangle(cornerRadius: 10, style: .continuous).strokeBorder(EP.hairline, lineWidth: EmeraldPearl.Geometry.hairline))
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("money.prepaidLeft")
    }

    private func cell(_ label: String, _ cents: Int, income: Bool) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            HStack(spacing: 4) {
                if income {
                    PiggyBankIcon(size: 17).foregroundStyle(EP.green)
                } else {
                    Text("💸").font(.system(size: amountSize)).accessibilityHidden(true)
                }
                Text(VamoFormat.money(cents)).font(.system(size: amountSize, weight: .bold).monospacedDigit()).epText(.primary)
            }
            Text(label).font(.caption).epText(.secondary)
        }
        .environment(\.epSurface, .white)
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.horizontal, 12)
        .padding(.vertical, 8)
        .background(RoundedRectangle(cornerRadius: 10, style: .continuous).fill(EP.white))
        .overlay(RoundedRectangle(cornerRadius: 10, style: .continuous).strokeBorder(EP.hairline, lineWidth: EmeraldPearl.Geometry.hairline))
        .accessibilityElement(children: .combine)
    }
}
