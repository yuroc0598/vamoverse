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
        let agenda: CalendarListResult
        let zone: String
    }

    @State private var choice = CalendarChipChoice()
    @State private var typeFilter = CalendarTypeFilter.all
    @State private var tab = CalendarViewTab.list
    @State private var anchor: String?
    @State private var extraDays = 0
    @State private var loadingMore = false

    var body: some View {
        Loaded(load: load) { data, reload in
            let scope = CalendarAgendaScope(data.agenda, viewer: checkoutScope(session) ?? "")
            let selected = choice.selected(in: scope)
            VStack(spacing: 0) {
                EPGreenRegion {
                    EPSegmented(selection: $tab, options: CalendarViewTab.allCases.map { (value: $0, label: $0.label) }, label: "View", identifier: "calendar.view",
                                optionIdentifier: { "calendar.view.\($0.rawValue)" })
                }
                if tab != .list {
                    PlayerRangeHost(tab: tab, anchor: anchor ?? CalendarAgenda.today(zone: data.zone) ?? "", choice: $choice,
                                    onAnchor: { anchor = $0 }, onDay: { anchor = $0; tab = .day }, onToday: { anchor = CalendarAgenda.today(zone: data.zone) ?? anchor })
                } else {
                    EPGreenRegion { AgendaChipBar(scope: scope, choice: $choice, typeFilter: $typeFilter) }
                    EPSheet {
                        List {
                            AgendaSections(scope: scope, selected: selected, zone: data.zone, notes: notes(data), typeFilter: typeFilter,
                                           showLater: showLater(scope: scope, today: data.agenda.today, extraDays: extraDays), loadingMore: loadingMore,
                                           onShowLater: { extraDays += CalendarAgenda.laterSpan; loadingMore = true; Task { @MainActor in await reload(); loadingMore = false } },
                                           extraDays: extraDays, through: windowEnd(today: data.agenda.today, extraDays: extraDays))
                let shown = CalendarAgenda.shownLinks(items: scope.items, today: scope.today)
                let outsideInvites = data.bookings.filter { $0.inviteGroup != nil && !shown.bookings.contains($0.booking.id) }
                if !outsideInvites.isEmpty {
                    Section(header: SageHeader("Your bookings")) {
                        ForEach(outsideInvites) { item in
                            NavigationLink(value: AppLink.booking(id: item.booking.id, token: nil)) {
                                if let group = item.inviteGroup {
                                    HStack {
                                        Text(group.text).font(.subheadline)
                                        Spacer()
                                        if let action = group.actionLabel { StatusBadge(text: action, variant: "warning") }
                                    }
                                    .accessibilityIdentifier("home.inviteGroup")
                                }
                            }
                            .accessibilityIdentifier("home.booking")
                        }
                    }
                }
                let outsideSignups = data.signups.filter { $0.nextMatch != nil && !shown.registrations.contains($0.registration.id) }
                if !outsideSignups.isEmpty {
                    Section(header: SageHeader("Camps and tournaments")) {
                        ForEach(outsideSignups) { item in
                            NavigationLink(value: AppLink.registration(id: item.registration.id, token: nil)) {
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(item.event.title).fontWeight(.medium)
                                    if let next = item.nextMatch {
                                        Text(CalendarAgenda.nextMatchLine(round: next.roundLabel, startsAt: next.startsAt, court: next.courtLabel, zone: item.event.timezone))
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
                    Section(header: SageHeader("Packages")) {
                        ForEach(usable) { credit in
                            Text("\(credit.creditsLeft) left · \(credit.name) with \(credit.providerName)"
                                 + (credit.expiresAt.map { " · until \(VamoFormat.date($0, timeZone: defaultTimeZone))" } ?? ""))
                                .font(.subheadline)
                        }
                    }
                }
                if Features.coHosts || account.isProvider, let hosting = data.hosting, !hosting.items.isEmpty || !hosting.invites.isEmpty {
                    Section {
                        ForEach(hosting.items.prefix(3)) { event in NavigationLink(value: AppLink.manageEvent(id: event.id)) { EventRow(event: event) } }
                        NavigationLink(value: AppLink.hosting()) {
                            Text(hosting.invites.isEmpty || !Features.coHosts ? "Your camps and tournaments" : "\(hosting.invites.count) invitation\(hosting.invites.count == 1 ? "" : "s") to co-host").font(.subheadline)
                        }
                    } header: { SageCopy {
                        Text("Camps & tournaments")
                    } }
                }
                if !data.coaches.isEmpty {
                    Section(header: SageHeader("Your coaches")) {
                        ForEach(data.coaches) { coach in
                            NavigationLink(value: AppLink.provider(slug: coach.slug)) {
                                Text(coach.name).fontWeight(.medium) + Text(coach.headline.map { " · \($0)" } ?? "").foregroundStyle(SagePaint.secondaryText)
                            }
                        }
                    }
                }

                        }
                        .listStyle(.plain)
                        .refreshable {
                            session.clearLetIn()
                            await reload()
                        }
                    }
                }
            }
            .background(EP.hero.ignoresSafeArea())
            .epNavigationBar()
        }
        .navigationTitle("Calendar")
        .navigationBarTitleDisplayMode(.inline)
    }

    private func notes(_ data: Data) -> [String: [String]] {
        var invites: [String: [String]] = [:]
        for item in data.bookings {
            guard let group = item.inviteGroup else { continue }
            invites[item.booking.id] = [group.text] + (group.actionLabel.map { [$0] } ?? [])
        }
        var matches: [String: String] = [:]
        for item in data.signups {
            guard let next = item.nextMatch else { continue }
            matches[item.registration.id] = CalendarAgenda.nextMatchLine(round: next.roundLabel, startsAt: next.startsAt, court: next.courtLabel, zone: item.event.timezone)
        }
        return CalendarAgenda.notes(items: data.agenda.items, nextMatches: matches, invites: invites)
    }

    private func windowEnd(today: String, extraDays: Int) -> String? {
        CivilDate.add(today, days: CalendarAgenda.days - 1 + extraDays)
    }

    private func showLater(scope: CalendarAgendaScope, today: String, extraDays: Int) -> Bool {
        guard let end = windowEnd(today: today, extraDays: extraDays) else { return false }
        return CalendarAgenda.canShowLater(through: end, today: today)
            && scope.items.contains(where: { $0.date > end && !$0.isCancelled })
    }

    private func load() async throws(APIError) -> Data {
        let zone = TimeZone.current.identifier
        guard let today = CalendarAgenda.today(zone: zone), let input = CalendarAgenda.agendaInput(today: today, zone: zone, extraDays: extraDays) else {
            throw APIError(code: "client", message: "Can’t read this device’s time zone.", status: 0)
        }
        async let agenda = session.api.run(.getCalendar, input)
        async let bookings: [MyBooking] = session.api.allPages(.listBookings, BookingsMineInput())
        async let credits: [PackagePurchase] = session.api.allPages(.listCredits, NoInput())
        async let coaches: [MyCoach] = session.api.allPages(.listMyCoaches, NoInput())
        let hosting = try? await session.api.run(.listHostedEvents, HostingInput())
        let signups: [MyRegistration] = (try? await session.api.allPages(.listRegistrations, MineInput())) ?? []
        do { return try await Data(bookings: bookings, credits: credits, coaches: coaches, hosting: hosting, signups: signups, agenda: agenda, zone: zone) } catch let error as APIError { throw error } catch { throw APIError(code: "internal", message: "Something went wrong.", status: 0) }
    }
}

let defaultTimeZone = "America/Los_Angeles"
