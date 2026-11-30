import SwiftUI
import VamoKit

struct SessionScreen: View {
    let sessionId: String
    @Environment(SessionStore.self) private var session

    var body: some View {
        Loaded(load: { () async throws(APIError) in try await session.api.run(.sessionsView, SessionIdInput(sessionId: sessionId)) }) { page, reload in
            ScrollView {
                VStack(alignment: .leading, spacing: 16) {
                    Card {
                        HStack(alignment: .top) {
                            VStack(alignment: .leading, spacing: 4) {
                                NavigationLink(value: AppLink.provider(slug: page.session.providerSlug)) { Text(page.session.providerName).font(.subheadline) }
                                Text(page.session.title).font(.title2.bold())
                            }
                            Spacer()
                            ShareLink(item: session.api.baseURL.appending(path: "s/\(page.session.id)")) { Image(systemName: "square.and.arrow.up") }
                                .accessibilityLabel("Share")
                        }
                        if page.session.isCancelled {
                            StatusBadge(text: "Cancelled" + (page.session.cancelReason.map { ": \($0)" } ?? ""), variant: "error")
                        }
                        SessionDetails(session: page.session)
                    }
                    if page.isOwner {
                        NavigationLink(value: AppLink.manageSession(id: page.session.id)) { linkCard("Manage this \(Labels.shared.offeringNoun(page.session.kind))") }
                    } else if let active = page.activeBooking {
                        NavigationLink(value: AppLink.booking(id: active.id, token: nil)) {
                            linkCard("You have a booking here (\(active.status)). View or change it →")
                        }
                        .accessibilityIdentifier("session.existingBooking")
                    } else if page.bookable {
                        BookPanel(page: page, reload: reload)
                    } else if let busy = page.busyText {
                        Text(busy).font(.subheadline).foregroundStyle(.secondary).frame(maxWidth: .infinity).accessibilityIdentifier("session.busy")
                    } else {
                        Text("This \(Labels.shared.offeringNoun(page.session.kind)) is no longer open for booking.").font(.subheadline).foregroundStyle(.secondary).frame(maxWidth: .infinity)
                    }
                }
                .padding()
            }
            .background(Color(.systemGroupedBackground).ignoresSafeArea())
            .refreshable { await reload() }
        }
        .navigationBarTitleDisplayMode(.inline)
    }

    private func linkCard(_ text: String) -> some View {
        Card { Text(text).fontWeight(.medium).frame(maxWidth: .infinity) }
    }
}

private struct BookPanel: View {
    let page: SessionPage
    let reload: @MainActor () async -> Void
    @Environment(SessionStore.self) private var session
    @Environment(Toasts.self) private var toasts
    @Environment(Navigator.self) private var navigator
    @State private var playerId: String = ""
    @State private var useCredit = true
    @State private var pending = false
    @State private var checkout: HostedPage?
    @State private var afterCheckout: AppLink?
    @State private var addingLevel: Player?
    @State private var method: PayMethod?

    private var full: Bool { page.session.isFull }
    private var payOptions: [PayOption] { page.session.payOptions ?? [] }
    private var creditPays: Bool { page.credits > 0 && useCredit && !full }
    private var chosen: PayOption? { payOptions.count == 1 ? payOptions[0] : payOptions.first { $0.method == method } }
    private var needsChoice: Bool { !creditPays && payOptions.count > 1 && chosen == nil }
    private var selected: Player? { page.family.first { $0.id == playerId } }

    private var label: String {
        if full { return "Join the waitlist" }
        if creditPays { return "Use your package" }
        if chosen?.method == "card" { return chosen?.cardTiming == "at_booking" ? "Book and pay" : "Book (pay after)" }
        return "Book"
    }

    var body: some View {
        Card {
            Text(full ? "This \(Labels.shared.offeringNoun(page.session.kind)) is full" : "Book your spot").font(.headline)
            if full {
                Text("Join the waitlist. If a spot opens we’ll text and email you right away; nothing is charged until then.")
                    .font(.subheadline).foregroundStyle(.secondary)
            }
            if page.family.count > 1 {
                Picker("Who’s playing?", selection: $playerId) {
                    ForEach(page.family) { player in Text(player.isJunior ? "\(player.displayName) (junior)" : "\(player.displayName) (me)").tag(player.id) }
                }
                .accessibilityIdentifier("book.player")
            }
            if let player = selected, player.needsRatingOrTier == true {
                Text(Labels.shared.levelGate("addForPlayer", ["name": player.displayName])).font(.subheadline)
                Button("Add it") { addingLevel = player }.buttonStyle(.bordered).accessibilityIdentifier("book.addLevel")
            } else if let message = selected?.eligibility?.message {
                Text(message).font(.subheadline).foregroundStyle(.secondary)
            }
            if page.credits > 0 {
                Toggle("Use your package (\(page.credits) left)", isOn: $useCredit)
            }
            if !creditPays && payOptions.count > 1 {
                Text("How you’ll pay").font(.subheadline.weight(.medium))
                PayOptionPicker(options: payOptions, selection: Binding { method ?? "" } set: { method = $0 })
            } else if !creditPays, let only = payOptions.first {
                Text(PayText.fee(only.processingFeeCents)).font(.caption).foregroundStyle(.secondary)
            }
            Button(action: book) {
                Text(pending ? "Booking…" : label).frame(maxWidth: .infinity)
            }
            .buttonStyle(.borderedProminent)
            .controlSize(.large)
            .disabled(pending || needsChoice)
            .accessibilityIdentifier("book.submit")
        }
        .onAppear { if playerId.isEmpty { playerId = page.family.first?.id ?? "" } }
        .sheet(item: $addingLevel) { player in
            NavigationStack {
                Form { PlayerProfileForm(player: player, showName: false) { addingLevel = nil; await reload() } }
                    .navigationTitle(player.displayName)
                    .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Cancel") { addingLevel = nil } } }
            }
        }
        .checkoutSession($checkout) { _ in
            if let link = afterCheckout { navigator.open(link, isProvider: session.account?.isProvider ?? false) }
            afterCheckout = nil
            Task { await reload() }
        }
    }

    private func book() {
        pending = true
        Task {
            defer { pending = false }
            let input = CreateBookingInput(sessionId: page.session.id, playerId: playerId.isEmpty ? nil : playerId, useCredit: useCredit,
                                           method: creditPays ? nil : chosen?.method)
            let result: BookingCreated
            do throws(APIError) {
                result = try await session.api.run(.bookingsCreate, input)
            } catch {
                session.handle(error)
                toasts.error(error)
                if error.reason == "rating_or_tier_missing", let player = page.family.first(where: { $0.id == (error.detail("playerId") ?? playerId) }) {
                    addingLevel = player
                }
                return
            }
            let link = AppLink.parse(result.manageUrl)
            if let url = result.checkoutUrl {
                afterCheckout = link
                checkout = HostedPage(url: url)
            } else {
                navigator.open(link, isProvider: session.account?.isProvider ?? false)
                await reload()
            }
        }
    }
}
