import SwiftUI
import VamoKit

struct HomeScreen: View {
    let account: Account
    @Environment(SessionStore.self) private var session
    @Environment(Navigator.self) private var navigator

    struct Data: Sendable {
        let bookings: [MyBooking]
        let credits: [PackagePurchase]
        let coaches: [MyCoach]
        let hosting: HostingList?
        let signups: [MyRegistration]
        let toPay: ToPay?
        let todo: TodoList?
    }

    var body: some View {
        Loaded(load: load) { data, reload in
            List {
                if let todo = data.todo { TodoSection(list: todo, reload: reload) }
                if let toPay = data.toPay, toPay.count > 0 {
                    Section {
                        NavigationLink(value: AppLink.payments) {
                            Label(toPay.title, systemImage: "creditcard").fontWeight(.medium)
                        }
                        .accessibilityIdentifier("home.toPay")
                    }
                }
                Section("Your bookings") {
                    if data.bookings.isEmpty {
                        VStack(alignment: .leading, spacing: 8) {
                            Text("Nothing booked yet").font(.headline)
                            Text("Find a coach, a group lesson, or a paid hitting partner.").foregroundStyle(.secondary)
                            Button("Find lessons") { navigator.open(.find, isProvider: account.isProvider) }.buttonStyle(.borderedProminent)
                        }
                        .padding(.vertical, 6)
                    }
                    ForEach(data.bookings) { item in
                        NavigationLink(value: AppLink.booking(id: item.booking.id, token: nil)) {
                            if let group = item.inviteGroup {
                                HStack {
                                    Text(group.text).font(.subheadline)
                                    Spacer()
                                    if let action = group.actionLabel { StatusBadge(text: action, variant: "warning") }
                                }
                                .accessibilityIdentifier("home.inviteGroup")
                            } else {
                                VStack(alignment: .leading, spacing: 2) {
                                    SessionRow(session: item.session) {
                                        StatusBadge(text: badge(item.booking), variant: item.booking.status == "confirmed" ? "success" : "warning")
                                    }
                                    if let price = item.priceText { Text(price).font(.caption).foregroundStyle(.secondary) }
                                }
                            }
                        }
                        .accessibilityIdentifier("home.booking")
                    }
                }
                if !data.signups.isEmpty {
                    Section("Camps and tournaments") {
                        ForEach(data.signups) { item in
                            NavigationLink(value: AppLink.registration(id: item.registration.id, token: nil)) {
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(item.event.title).fontWeight(.medium)
                                    Text([item.registration.playerName, item.groupLine ?? [item.registration.optionLabel, EventText.dateRange(item.event.startDate, item.event.endDate)].compactMap { $0 }.joined(separator: " · ")].compactMap { $0 }.joined(separator: " · "))
                                        .font(.caption).foregroundStyle(.secondary)
                                    if let status = item.statusText { Text(status).font(.caption) }
                                    if let next = item.nextMatch {
                                        Text("Next match: \(next.roundLabel)" + (next.startsAt.map { " · \(VamoFormat.dateTime($0, timeZone: item.event.timezone))" } ?? "")
                                             + (next.courtLabel.map { " · \($0)" } ?? ""))
                                            .font(.caption.weight(.medium))
                                    }
                                }
                            }
                            .accessibilityIdentifier("home.signup")
                        }
                    }
                }
                let usable = data.credits.filter(\.isUsable)
                if !usable.isEmpty {
                    Section("Packages") {
                        ForEach(usable) { credit in
                            Text("\(credit.creditsLeft) left · \(credit.name) with \(credit.providerName)"
                                 + (credit.expiresAt.map { " · until \(VamoFormat.date($0, timeZone: defaultTimeZone))" } ?? ""))
                                .font(.subheadline)
                        }
                    }
                }
                if let hosting = data.hosting, !hosting.events.isEmpty || !hosting.invites.isEmpty {
                    Section {
                        ForEach(hosting.events.prefix(3)) { event in NavigationLink(value: AppLink.manageEvent(id: event.id)) { EventRow(event: event) } }
                        NavigationLink(value: AppLink.hosting()) {
                            Text(hosting.invites.isEmpty || !Features.coHosts ? "Your camps and tournaments" : "\(hosting.invites.count) invitation\(hosting.invites.count == 1 ? "" : "s") to co-host").font(.subheadline)
                        }
                    } header: {
                        Text("Camps & tournaments")
                    }
                }
                if !data.coaches.isEmpty {
                    Section("Your coaches") {
                        ForEach(data.coaches) { coach in
                            NavigationLink(value: AppLink.provider(slug: coach.slug)) {
                                Text(coach.name).fontWeight(.medium) + Text(coach.headline.map { " · \($0)" } ?? "").foregroundStyle(.secondary)
                            }
                        }
                    }
                }
            }
            .refreshable { await reload() }
        }
        .navigationTitle("Hi, \(account.firstName)")
    }

    private func badge(_ booking: Booking) -> String {
        (booking.playerName == account.displayName ? "" : "\(booking.playerName) · ") + Labels.shared.bookingStatus(booking.status)
    }

    private func load() async throws(APIError) -> Data {
        async let bookings = session.api.run(.bookingsMine, BookingsMineInput())
        async let credits = session.api.run(.creditsMine)
        async let coaches = session.api.run(.coachesMine)
        let hosting = try? await session.api.run(.eventsHosting, HostingInput())
        let signups = (try? await session.api.run(.eventsMine, MineInput())) ?? []
        let toPay = try? await session.api.run(.paymentsToPay)
        let todo = try? await session.api.run(.todoList)
        do { return try await Data(bookings: bookings, credits: credits, coaches: coaches, hosting: hosting, signups: signups, toPay: toPay, todo: todo) } catch let error as APIError { throw error } catch { throw APIError(code: "internal", message: "Something went wrong.", status: 0) }
    }
}

let defaultTimeZone = "America/Los_Angeles"
