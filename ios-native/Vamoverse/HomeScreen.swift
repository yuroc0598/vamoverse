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
    }

    var body: some View {
        Loaded(load: load) { data, reload in
            List {
                Section("Your bookings") {
                    if data.bookings.isEmpty {
                        VStack(alignment: .leading, spacing: 8) {
                            Text("Nothing booked yet").font(.headline)
                            Text("Find a coach, clinic, or hitting partner.").foregroundStyle(.secondary)
                            Button("Find sessions") { navigator.open(.find, isProvider: account.isProvider) }.buttonStyle(.borderedProminent)
                        }
                        .padding(.vertical, 6)
                    }
                    ForEach(data.bookings) { item in
                        NavigationLink(value: AppLink.booking(id: item.booking.id, token: nil)) {
                            SessionRow(session: item.session) {
                                StatusBadge(text: badge(item.booking), variant: item.booking.status == "confirmed" ? "success" : "warning")
                            }
                        }
                        .accessibilityIdentifier("home.booking")
                    }
                }
                if !data.signups.isEmpty {
                    Section("Camps and matches") {
                        ForEach(data.signups) { item in
                            NavigationLink(value: AppLink.registration(id: item.registration.id, token: nil)) {
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(item.event.title).fontWeight(.medium)
                                    Text([item.registration.playerName, item.registration.optionLabel, EventText.dateRange(item.event.startDate, item.event.endDate)].compactMap { $0 }.joined(separator: " · "))
                                        .font(.caption).foregroundStyle(.secondary)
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
                    Section("Package credits") {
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
                        NavigationLink(value: AppLink.hosting) {
                            Text(hosting.invites.isEmpty ? "All events you host" : "\(hosting.invites.count) invitation\(hosting.invites.count == 1 ? "" : "s") to co-host").font(.subheadline)
                        }
                    } header: {
                        Text("Hosting")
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
        do { return try await Data(bookings: bookings, credits: credits, coaches: coaches, hosting: hosting, signups: signups) } catch let error as APIError { throw error } catch { throw APIError(code: "internal", message: "Something went wrong.", status: 0) }
    }
}

let defaultTimeZone = "America/Los_Angeles"
