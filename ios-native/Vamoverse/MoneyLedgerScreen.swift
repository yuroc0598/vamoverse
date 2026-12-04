import SwiftUI
import VamoKit

struct MoneyLedgerScreen: View {
    @Environment(SessionStore.self) private var session
    @Environment(\.scenePhase) private var scenePhase
    @State private var selection = MoneyLedgerSegment.pending
    @State private var segmentChosen = false
    @State private var ledger = MoneyLedgerRead()
    @State private var checks: MoneySummary.ClaimChecks?
    @State private var claimsRequest = 0

    var body: some View {
        let status = ledger.status(selection)
        let snapshot = ledger.snapshot
        let hasRows = selection == .pending ? !(snapshot?.pending.isEmpty ?? true) : !(snapshot?.completed.isEmpty ?? true)
        List {
            if let checks {
                let standalone = checks.rows.filter { $0.sharedOrder != true }
                if !standalone.isEmpty {
                    Section(checks.title) {
                        ForEach(standalone) { row in ClaimCheckRow(row: row, reload: refresh) }
                    }
                }
            }
            if status != .loaded {
                Section {
                    statusRow(status)
                    if status == .loading && !hasRows {
                        ForEach(0..<3) { _ in loadingRow }
                    }
                }
            }
            if let snapshot {
                if selection == .pending {
                    ForEach(snapshot.pending) { row in
                        MoneyLedgerRowView(row: row, isPending: true, reload: refresh)
                    }
                } else {
                    ForEach(snapshot.completed) { month in
                        Section(month.monthText) {
                            ForEach(month.rows) { row in
                                MoneyLedgerRowView(row: row, isPending: false, reload: refresh)
                            }
                        }
                    }
                    if ledger.canLoadOlder, let before = snapshot.nextBefore {
                        Color.clear.frame(height: 1)
                            .accessibilityHidden(true)
                            .onAppear { Task { await read(before: before) } }
                    }
                }
            }
            Section {
                if session.account?.isProvider == true {
                    NavigationLink(Labels.shared.moneyLine("last30Days"), value: AppLink.money(month: ""))
                }
                NavigationLink("Receipts", value: AppLink.payments)
            }
        }
        .listStyle(.plain)
        .safeAreaInset(edge: .top, spacing: 0) {
            MoneySegmentBar(selection: Binding(get: { selection }, set: { segmentChosen = true; selection = $0 }))
        }
        .task { await refresh() }
        .refreshable { await refresh() }
        .onChange(of: scenePhase) { _, phase in
            if phase == .active, ledger.snapshot != nil { Task { await refresh() } }
        }
    }

    private func statusRow(_ status: MoneyLedgerRead.Status) -> some View {
        let message: String = switch status {
        case .loading: "Loading payments…"
        case .failed: "I couldn’t load payments."
        case .incomplete: "Some payments aren’t shown yet."
        case .empty: selection.empty
        case .loaded: ""
        }
        return VStack(alignment: .leading, spacing: 4) {
            Text(message)
                .font(.subheadline)
                .foregroundStyle(.secondary)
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
        .foregroundStyle(Color(.tertiarySystemFill))
        .accessibilityHidden(true)
    }

    @MainActor
    private func refresh() async {
        async let claims: Void = readClaimChecks()
        await read()
        await claims
    }

    @MainActor
    private func readClaimChecks() async {
        guard session.account?.isProvider == true else { return }
        claimsRequest += 1
        let request = claimsRequest
        let generation = session.signInGeneration
        let summary = try? await session.api.run(.moneySummary, MoneyInput())
        guard request == claimsRequest, generation == session.signInGeneration, let summary else { return }
        checks = summary.claimChecks
    }

    @MainActor
    private func read(before: String? = nil) async {
        guard let request = ledger.begin(before: before) else { return }
        let generation = session.signInGeneration
        let timezone = before == nil ? TimeZone.current.identifier : (ledger.snapshot?.timezone ?? TimeZone.current.identifier)
        do {
            let page = try await session.api.run(.moneyLedger, MoneyLedgerInput(timezone: timezone, before: before))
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

/// The r4 Completed | Pending selector: two flat 44pt tabs, muted until chosen, then the accent with a 2pt underline
/// over a hairline. Same choices, same order and same selection state as the stock segmented picker it replaces.
struct MoneySegmentBar: View {
    @Binding var selection: MoneyLedgerSegment
    @Environment(\.colorScheme) private var scheme

    private var light: Bool { scheme == .light }

    var body: some View {
        HStack(spacing: 0) {
            ForEach([MoneyLedgerSegment.completed, .pending], id: \.self) { segment in
                tab(segment, selected: selection == segment)
            }
        }
        .background(.bar)
        .overlay(alignment: .bottom) {
            Rectangle().fill(light ? CalendarPalette.line : Color(.separator)).frame(height: 1).accessibilityHidden(true)
        }
        .accessibilityElement(children: .contain)
        .accessibilityLabel("Money")
        .accessibilityIdentifier("money.segment")
    }

    private func tab(_ segment: MoneyLedgerSegment, selected: Bool) -> some View {
        let accent = light ? CalendarPalette.accent : Color.accentColor
        return Button {
            selection = segment
        } label: {
            Text(segment.title)
                .font(.footnote.weight(selected ? .bold : .semibold))
                .foregroundStyle(selected ? accent : (light ? CalendarPalette.muted : Color.secondary))
                .frame(maxWidth: .infinity, minHeight: 44)
                .overlay(alignment: .bottom) {
                    Rectangle().fill(selected ? accent : Color.clear).frame(height: 2).accessibilityHidden(true)
                }
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(selected ? .isSelected : [])
        .accessibilityIdentifier("money.segment.\(segment.rawValue)")
    }
}
