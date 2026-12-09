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

    var body: some View {
        EPScreen(title: "Calendar sync") {
            ScrollView {
                EPGroupedCard {
                    ForEach(CalendarSyncProvider.allCases) { provider in
                        if provider != .apple { EPCardDivider() }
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
    }

    private func reload() async {
        feeds = await perform(session, toasts, refresh: false, { () async throws(APIError) in
            try await session.api.run(.calendarProviderFeedStatus)
        }) ?? feeds
    }

    private func label(_ provider: CalendarSyncProvider) -> String? {
        UserDefaults.standard.string(forKey: "vamoverse.calendar.label.\(provider.rawValue)")
    }

    private func activeTitle(_ provider: CalendarSyncProvider) -> String? {
        if provider == .apple { return apple.binding?.title }
        guard let feeds, feeds.state(of: provider) == .subscribed else { return nil }
        return label(provider)
    }

    private func subtitle(_ provider: CalendarSyncProvider) -> String {
        if provider == .apple {
            return apple.binding.map { CalendarSyncCopy.connectedLabel($0.title) } ?? CalendarSyncCopy.notConnected
        }
        guard let feeds else { return CalendarSyncCopy.notConnected }
        switch feeds.state(of: provider) {
        case .disconnected, .linkReady: return CalendarSyncCopy.notConnected
        case .subscribed:
            if let name = label(provider) { return CalendarSyncCopy.subscribedLabel(name) }
            return CalendarSyncCopy.subscribed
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
                Text(provider.title).font(.subheadline.weight(.semibold)).epText(.primary)
                Text(subtitle(provider)).font(.caption).epText(.secondary)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            if isConnected(provider) {
                Button(CalendarSyncCopy.switch) { Task { await connect(provider) } }
                    .buttonStyle(EPButtonStyle(role: .secondary, fillsWidth: false))
                    .accessibilityIdentifier("calendar.\(provider.rawValue).switch")
                Button(CalendarSyncCopy.disconnect) { disconnecting = provider }
                    .buttonStyle(EPButtonStyle(role: .secondary, fillsWidth: false))
                    .accessibilityIdentifier("calendar.\(provider.rawValue).disconnect")
            } else {
                Button(CalendarSyncCopy.connect) { Task { await connect(provider) } }
                    .buttonStyle(EPButtonStyle(role: .secondary, fillsWidth: false))
                    .accessibilityIdentifier("calendar.\(provider.rawValue).connect")
            }
        }
        .padding(.vertical, 10)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("calendar.\(provider.rawValue)")
    }

    private func connect(_ provider: CalendarSyncProvider) async {
        await apple.refresh()
        choosing = provider
    }

    private func pick(_ provider: CalendarSyncProvider, calendar: CalendarDeviceCalendar) async {
        choosing = nil
        if provider == .apple {
            apple.bind(calendar)
            toasts.success(CalendarSyncCopy.connectedToast)
            return
        }
        UserDefaults.standard.set(calendar.title, forKey: "vamoverse.calendar.label.\(provider.rawValue)")
        if let link = await perform(session, toasts, refresh: false, { () async throws(APIError) in
            try await session.api.run(.calendarConnectProviderFeed, ProviderFeedInput(provider: provider))
        }) {
            toasts.success(CalendarSyncCopy.connectedToast)
            sheet = link
        }
    }

    private func disconnect(_ provider: CalendarSyncProvider) async {
        disconnecting = nil
        if provider == .apple {
            apple.unbind()
        } else {
            guard await perform(session, toasts, refresh: false, { () async throws(APIError) in
                try await session.api.run(.calendarDisconnectProviderFeed, ProviderFeedInput(provider: provider))
            }) != nil else { return }
            UserDefaults.standard.removeObject(forKey: "vamoverse.calendar.label.\(provider.rawValue)")
        }
        toasts.success(CalendarSyncCopy.disconnectedToast)
        await reload()
    }
}

private struct CalendarChooseScreen: View {
    let provider: CalendarSyncProvider
    let calendars: [CalendarDeviceCalendar]
    let activeTitle: String?
    let accessHint: Bool
    let pick: (CalendarDeviceCalendar) async -> Void

    var body: some View {
        EPScreen(title: CalendarSyncCopy.chooseCalendar) {
            ScrollView {
                VStack(alignment: .leading, spacing: 8) {
                    Text(provider.title)
                        .font(.subheadline)
                        .epText(.secondary)
                        .padding(.horizontal, EmeraldPearl.Geometry.sheetPadding)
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
    let provider: CalendarSyncProvider
    let link: ProviderFeedLink
    let done: () async -> Void
    @Environment(Toasts.self) private var toasts

    private var instruction: String {
        provider == .google ? CalendarSyncCopy.googleInstruction : CalendarSyncCopy.outlookInstruction
    }

    var body: some View {
        EPScreen(title: provider.title) {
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
