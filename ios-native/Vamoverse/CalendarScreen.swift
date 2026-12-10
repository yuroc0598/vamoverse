import SwiftUI
import VamoKit

struct CalendarScreen: View {
    @Environment(SessionStore.self) private var session
    @Environment(Toasts.self) private var toasts
    @State private var apple = AppleCalendarStore()
    @State private var feeds: ProviderFeedStatus?
    @State private var choosing: CalendarSyncProvider?
    @State private var sheet: ProviderFeedLink?
    @State private var disconnecting: CalendarSyncProvider?
    @Environment(Navigator.self) private var navigator

    var body: some View {
        EPPageScreen(title: nil, header: {
            EPPageHeader(title: "Calendar sync", back: { navigator.pop() })
        }) {
            ScrollView {
                EPGroupedCard {
                    ForEach(Array(CalendarSyncProvider.allCases.enumerated()), id: \.element) { index, provider in
                        if index > 0 { EPCardDivider() }
                        providerRow(provider)
                    }
                }
                .padding(.horizontal, EmeraldPearl.Geometry.sheetPadding)
                .padding(.vertical, 12)
            }
            .refreshable { await reload() }
        }
        .task { await reload() }
        .navigationDestination(item: $choosing) { provider in
            CalendarChooseScreen(provider: provider, calendars: apple.calendars, activeTitle: activeTitle(provider), accessHint: apple.accessRequested && !apple.accessGranted) { calendar in
                await pick(provider, calendar: calendar)
            }
        }
        .sheet(item: $sheet) { link in
            CalendarSubscribeSheet(provider: CalendarSyncProvider(rawValue: link.provider) ?? .google, link: link) {
                sheet = nil
                await reload()
            }
        }
        .alert(CalendarSyncCopy.disconnectTitle, isPresented: Binding(get: { disconnecting != nil }, set: { if !$0 { disconnecting = nil } })) {
            Button(CalendarSyncCopy.back, role: .cancel) {}
            Button(CalendarSyncCopy.disconnect, role: .destructive) {
                if let provider = disconnecting { Task { await disconnect(provider) } }
            }
        } message: {
            Text(CalendarSyncCopy.disconnectMessage)
        }
        .navigationBarBackButtonHidden(true)
        .toolbar(.hidden, for: .navigationBar)
    }

    private func reload() async {
        feeds = await perform(session, toasts, refresh: false, { () async throws(APIError) in
            try await session.api.run(.calendarProviderFeedStatus)
        }) ?? feeds
    }

    private func activeTitle(_ provider: CalendarSyncProvider) -> String? {
        if provider == .apple { return apple.binding?.title }
        return nil
    }

    private func subtitle(_ provider: CalendarSyncProvider) -> String {
        if provider == .apple {
            return apple.binding.map { CalendarSyncCopy.connectedLabel($0.title) } ?? CalendarSyncCopy.notConnected
        }
        guard let feeds else { return CalendarSyncCopy.notConnected }
        switch feeds.state(of: provider) {
        case .disconnected, .linkReady: return CalendarSyncCopy.notConnected
        case .subscribed: return CalendarSyncCopy.subscribed
        }
    }

    private func isConnected(_ provider: CalendarSyncProvider) -> Bool {
        provider == .apple ? apple.binding != nil : (feeds?.state(of: provider) == .subscribed)
    }

    @ViewBuilder
    private func providerRow(_ provider: CalendarSyncProvider) -> some View {
        HStack(spacing: 12) {
            Image(systemName: "calendar")
                .foregroundStyle(EP.text(.secondary, on: .white))
                .frame(width: 24)
                .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 2) {
                Text(provider.title).font(.subheadline.weight(.bold)).epText(.primary).lineLimit(1)
                Text(subtitle(provider)).font(.caption).epText(.secondary).lineLimit(1)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            if isConnected(provider) {
                if provider != .apple {
                    Button(CalendarSyncCopy.switch) { Task { await connect(provider) } }
                        .buttonStyle(EPButtonStyle(role: .secondary, fillsWidth: false))
                        .accessibilityIdentifier("calendar.\(provider.rawValue).switch")
                }
                Button { disconnecting = provider } label: {
                    Text(CalendarSyncCopy.disconnect)
                        .font(.system(size: 15, weight: .semibold))
                        .foregroundStyle(EP.green)
                        .padding(.horizontal, 12)
                        .frame(minHeight: 44)
                        .overlay(RoundedRectangle(cornerRadius: EmeraldPearl.Geometry.buttonRadius, style: .continuous).strokeBorder(EP.green, lineWidth: EmeraldPearl.Geometry.buttonBorder))
                }
                .buttonStyle(.plain)
                .accessibilityIdentifier("calendar.\(provider.rawValue).disconnect")
            } else {
                Button { Task { await connect(provider) } } label: {
                    Text(CalendarSyncCopy.connect)
                        .font(.system(size: 15, weight: .semibold))
                        .foregroundStyle(EP.green)
                        .frame(width: 73, height: 43)
                        .overlay(RoundedRectangle(cornerRadius: EmeraldPearl.Geometry.buttonRadius, style: .continuous).strokeBorder(EP.green, lineWidth: EmeraldPearl.Geometry.buttonBorder))
                }
                .buttonStyle(.plain)
                .accessibilityIdentifier("calendar.\(provider.rawValue).connect")
            }
        }
        .frame(minHeight: 61)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("calendar.\(provider.rawValue)")
    }

    private func connect(_ provider: CalendarSyncProvider) async {
        if provider == .apple {
            await apple.refresh()
            choosing = provider
            return
        }
        if let link = await perform(session, toasts, refresh: false, { () async throws(APIError) in
            try await session.api.run(.calendarConnectProviderFeed, ProviderFeedInput(provider: provider))
        }) {
            sheet = link
        }
    }

    private func pick(_ provider: CalendarSyncProvider, calendar: CalendarDeviceCalendar) async {
        choosing = nil
        guard provider == .apple else { return }
        apple.bind(calendar)
        toasts.success(CalendarSyncCopy.connectedToast)
    }

    private func disconnect(_ provider: CalendarSyncProvider) async {
        disconnecting = nil
        if provider == .apple {
            apple.unbind()
        } else {
            guard await perform(session, toasts, refresh: false, { () async throws(APIError) in
                try await session.api.run(.calendarDisconnectProviderFeed, ProviderFeedInput(provider: provider))
            }) != nil else { return }
        }
        toasts.success(CalendarSyncCopy.disconnectedToast)
        await reload()
    }
}

private struct CalendarChooseScreen: View {
    @Environment(\.dismiss) private var dismiss
    let provider: CalendarSyncProvider
    let calendars: [CalendarDeviceCalendar]
    let activeTitle: String?
    let accessHint: Bool
    let pick: (CalendarDeviceCalendar) async -> Void

    var body: some View {
        EPPageScreen(title: nil, header: {
            EPPageHeader(title: CalendarSyncCopy.chooseCalendar, back: { dismiss() })
        }) {
            ScrollView {
                VStack(alignment: .leading, spacing: 8) {
                    Text(provider.title)
                        .font(.subheadline)
                        .epText(.secondary)
                        .padding(.horizontal, EmeraldPearl.Geometry.sheetPadding)
                        .accessibilityIdentifier("calendar.choose.subtitle")
                    EPGroupedCard {
                        if calendars.isEmpty {
                            Text(CalendarSyncCopy.noCalendars)
                                .font(.subheadline)
                                .epText(.secondary)
                                .padding(.vertical, 10)
                                .accessibilityIdentifier("calendar.choose.empty")
                            if accessHint {
                                Text(CalendarSyncCopy.accessOff)
                                    .font(.footnote)
                                    .epText(.secondary)
                                    .fixedSize(horizontal: false, vertical: true)
                            }
                        } else {
                            ForEach(Array(calendars.enumerated()), id: \.element) { index, calendar in
                                if index > 0 { EPCardDivider() }
                                Button { Task { await pick(calendar) } } label: {
                                    EPRowLabel(title: calendar.title, symbol: "calendar") { EPChevron() }
                                }
                                .buttonStyle(.plain)
                                .accessibilityIdentifier("calendar.choose.\(index)")
                            }
                        }
                    }
                    .padding(.horizontal, EmeraldPearl.Geometry.sheetPadding)
                    if let activeTitle {
                        Text(CalendarSyncCopy.connectedLabel(activeTitle))
                            .font(.subheadline)
                            .epText(.secondary)
                            .padding(.horizontal, EmeraldPearl.Geometry.sheetPadding)
                            .accessibilityIdentifier("calendar.choose.active")
                    }
                }
                .padding(.vertical, 12)
            }
        }
    }
}

private struct CalendarSubscribeSheet: View {
    @Environment(\.dismiss) private var dismiss
    let provider: CalendarSyncProvider
    let link: ProviderFeedLink
    let done: () async -> Void
    @Environment(Toasts.self) private var toasts

    private var instruction: String {
        provider == .google ? CalendarSyncCopy.googleInstruction : CalendarSyncCopy.outlookInstruction
    }

    var body: some View {
        EPPageScreen(title: nil, header: {
            EPPageHeader(title: provider.title, back: { dismiss() })
        }) {
            ScrollView {
                VStack(alignment: .leading, spacing: 12) {
                    Text(instruction)
                        .font(.subheadline)
                        .epText(.secondary)
                    Button(CalendarSyncCopy.copyLink) {
                        UIPasteboard.general.string = link.httpsUrl.absoluteString
                        toasts.success(Labels.shared.calendar("copied"))
                    }
                    .buttonStyle(EPButtonStyle(role: .secondary))
                    .accessibilityIdentifier("calendar.subscribe.copyLink")
                    Button(CalendarSyncCopy.done) { Task { await done() } }
                        .buttonStyle(EPButtonStyle(role: .primary))
                        .accessibilityIdentifier("calendar.subscribe.done")
                }
                .padding(.horizontal, EmeraldPearl.Geometry.sheetPadding)
                .padding(.vertical, 12)
            }
        }
        .accessibilityIdentifier("calendar.subscribe.\(provider.rawValue)")
    }
}
