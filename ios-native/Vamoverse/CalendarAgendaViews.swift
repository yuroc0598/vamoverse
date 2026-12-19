import SwiftUI
import UIKit
import VamoKit

struct AgendaChipBar: View {
    let scope: CalendarAgendaScope
    @Binding var choice: CalendarChipChoice
    var minHeight: CGFloat = 31

    var typeFilter: Binding<CalendarTypeFilter>? = nil

    var body: some View {
        if scope.chips.count > 1 || typeFilter != nil {
            let selected = choice.selected(in: scope)
            if let typeFilter {
                HStack(spacing: 8) {
                    AgendaFlow {
                        chipButtons(selected: selected)
                    }
                    .accessibilityElement(children: .contain)
                    .accessibilityIdentifier("calendar.chips")
                    CalendarTypeChip(filter: typeFilter, minHeight: minHeight)
                }
            } else {
                AgendaFlow {
                    chipButtons(selected: selected)
                }
                .accessibilityElement(children: .contain)
                .accessibilityIdentifier("calendar.chips")
            }
        }
    }

    @ViewBuilder
    private func chipButtons(selected: String) -> some View {
        ForEach(scope.chips, id: \.key) { chip in
            Button { choice.pick(chip.key, in: scope) } label: { chipLabel(chip).agendaChipLook(selected: selected == chip.key, minHeight: minHeight) }
                .accessibilityLabel(chip.label)
                .buttonStyle(.plain)
                .accessibilityAddTraits(selected == chip.key ? .isSelected : [])
                .accessibilityIdentifier("calendar.chip.\(chip.key)")
        }
    }
}

struct CalendarTypeChip: View {
    @Binding var filter: CalendarTypeFilter
    var minHeight: CGFloat = 31
    @State private var showMenu = false
    @FocusState private var chipFocused: Bool
    @FocusState private var focusedOption: CalendarTypeFilter?

    private func close(refocusChip: Bool = false) {
        showMenu = false
        focusedOption = nil
        if refocusChip { chipFocused = true }
    }

    var body: some View {
        Button { showMenu.toggle() } label: {
            HStack(spacing: 4) {
                Text(filter.short)
                VamoTypeGlyph(kind: .chevronDown, size: 12)
                    .foregroundStyle(EP.readable)
            }
            .modifier(TypeChipLook(filter: filter, minHeight: minHeight))
            .lineLimit(1)
            .fixedSize(horizontal: true, vertical: false)
            .layoutPriority(1)
        }
        .focused($chipFocused)
        .accessibilityLabel("Show: \(filter.label)")
        .accessibilityAddTraits(showMenu ? .isSelected : [])
        // 44pt hit with the 31pt visual AND rail: the clear background extends touch + AX
        // past the painted chip from BEHIND, so nothing sits above the pill.
        .background {
            Color.clear
                .frame(minWidth: 44, minHeight: 44)
                .contentShape(Rectangle())
                .accessibilityHidden(true)
        }
        .accessibilityIdentifier("calendar.typeFilter")
        .overlay {
            if showMenu {
                GeometryReader { geo in
                    Color.clear
                        .contentShape(Rectangle())
                        .frame(width: UIScreen.main.bounds.width, height: UIScreen.main.bounds.height)
                        .offset(x: -geo.frame(in: .global).minX, y: -geo.frame(in: .global).minY)
                        .onTapGesture { close() }
                        .accessibilityHidden(true)
                }
            }
        }
        .overlay(alignment: .topTrailing) {
            if showMenu {
                TypeFilterMenu(filter: $filter, focusedOption: $focusedOption, onPick: { filter = $0; close(refocusChip: true) }, onClose: { close(refocusChip: $0) })
                    .offset(y: 50)
            }
        }
    }
}

/// Item-2: filtered type chip takes the mock VVTYPE fill/ink/inset ring;
/// unfiltered (or legacy) chips keep the shared agenda look.
private struct TypeChipLook: ViewModifier {
    let filter: CalendarTypeFilter
    var minHeight: CGFloat = 31
    @Environment(\.epActive) private var epActive

    func body(content: Content) -> some View {
        if filter == .all || !epActive {
            content.agendaChipLook(selected: filter != .all, minHeight: minHeight)
        } else {
            content
                .font(.subheadline.weight(.medium))
                .foregroundStyle(filter.ink)
                .padding(.horizontal, 12)
                .frame(minHeight: minHeight)
                .background(RoundedRectangle(cornerRadius: EmeraldPearl.Geometry.chipRadius, style: .continuous).fill(filter.fill))
                .overlay(RoundedRectangle(cornerRadius: EmeraldPearl.Geometry.chipRadius, style: .continuous).strokeBorder(filter.ink))
                .contentShape(Rectangle())
        }
    }
}

/// Item-2: anchored type dropdown (mock `typeMenu`): glyph + full label +
/// Tabler check on the selected row; roving focus with ArrowUp/Down/Home/End;
/// Esc/Tab closes (Esc refocuses the chip).
private struct TypeFilterMenu: View {
    @Binding var filter: CalendarTypeFilter
    var focusedOption: FocusState<CalendarTypeFilter?>.Binding
    var onPick: (CalendarTypeFilter) -> Void
    var onClose: (Bool) -> Void

    private func moveFocus(from current: CalendarTypeFilter, delta: Int) {
        let all = CalendarTypeFilter.allCases
        guard let i = all.firstIndex(of: current) else { return }
        focusedOption.wrappedValue = all[(i + delta + all.count) % all.count]
    }

    var body: some View {
        VStack(spacing: 0) {
            ForEach(CalendarTypeFilter.allCases, id: \.self) { option in
                Button { onPick(option) } label: {
                    HStack(spacing: 8) {
                        VamoTypeGlyph(kind: option.typeGlyph, size: 20)
                            .foregroundStyle(option.ink)
                        Text(option.label)
                            .font(.subheadline)
                            .foregroundStyle(EP.ink)
                            .frame(maxWidth: .infinity, alignment: .leading)
                        if option == filter {
                            VamoTypeGlyph(kind: .check, size: 18)
                                .foregroundStyle(option.ink)
                        }
                    }
                    .padding(.horizontal, 12)
                    .frame(minHeight: 44)
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .focused(focusedOption, equals: option)
                .accessibilityLabel(option.label)
                .accessibilityAddTraits(option == filter ? .isSelected : [])
                .accessibilityIdentifier("calendar.typeFilter.option.\(option.rawValue)")
            }
        }
        .frame(minWidth: 220)
        .background(EP.white, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
        .shadow(radius: 8)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("calendar.typeFilter.menu")
        .onAppear { focusedOption.wrappedValue = filter }
        .onKeyPress(.downArrow) { moveFocus(from: focusedOption.wrappedValue ?? filter, delta: 1); return .handled }
        .onKeyPress(.upArrow) { moveFocus(from: focusedOption.wrappedValue ?? filter, delta: -1); return .handled }
        .onKeyPress(.home) { focusedOption.wrappedValue = CalendarTypeFilter.allCases.first; return .handled }
        .onKeyPress(.end) { focusedOption.wrappedValue = CalendarTypeFilter.allCases.last; return .handled }
        .onKeyPress(.escape) { onClose(true); return .handled }
        .onKeyPress(.tab) { onClose(true); return .handled }
    }
}

extension AgendaChipBar {
    @ViewBuilder fileprivate func chipLabel(_ chip: CalendarChip) -> some View {
        if chip.key.hasPrefix("kid") {
            HStack(spacing: 6) {
                Avatar(name: chip.label, photoUrl: chip.photoUrl, size: 20)
                Text(chip.label)
            }
        } else {
            Text(chip.label)
        }
    }
}

struct AgendaPayTag: View {
    let pay: CalendarTag

    var body: some View {
        Text(pay.label).agendaPayTagLook(notPaid: pay.key == "not_paid")
    }
}

struct AgendaRow: View {
    let item: CalendarListItem
    let zone: String
    let notes: [String]
    @Environment(CapabilitiesStore.self) private var capabilities
    @Environment(\.colorScheme) private var scheme
    @Environment(\.epActive) private var epActive
    @Environment(Navigator.self) private var navigator
    @Environment(SessionStore.self) private var session

    private var light: Bool { scheme == .light }

    private var subColor: Color { epActive ? EP.readable : AgendaLook.sub(light) }

    private var clashColor: Color { epActive ? EP.ink : AgendaLook.clash(light) }

    private var sub: String {
        [item.place, item.who].compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: " · ")
    }

    // E3: camp-day rows (eventId present) open the event-details page when the
    // capability is on; Attendance stays for flag OFF and from within the page.
    // The route carries the day id (camp days have no ses_ row; the loader
    // resolves roster/thread/price from the event id, ses_ only via view echo).
    private var effectiveRoute: AppLink? {
        if session.account?.isProvider == true, capabilities.enabled(.eventDetails), item.link.eventId != nil,
           let id = item.link.dayId ?? item.link.sessionId {
            return .manageSession(id: id)
        }
        return item.route
    }

    var body: some View {
        if let route = effectiveRoute {
            Button { navigator.open(route, isProvider: session.account?.isProvider ?? false) } label: { content }
                .buttonStyle(.plain)
                .accessibilityIdentifier("calendar.agenda.row.\(item.id)")
        } else {
            content.accessibilityIdentifier("calendar.agenda.row.\(item.id)")
        }
    }

    @ViewBuilder private var content: some View {
        if epActive { epContent } else { legacyContent }
    }

    private var shortTagSet: Set<String> { ["Paid", "Prepaid", "Invited", "Not paid", "Cancelled"] }

    private var rightPay: CalendarTag? {
        guard let pay = item.pay, shortTagSet.contains(pay.label) else { return nil }
        return pay
    }

    private var rightStatus: CalendarTag? {
        guard let status = item.status, shortTagSet.contains(status.label) else { return nil }
        return status
    }

    private var longPay: CalendarTag? {
        guard let pay = item.pay, !shortTagSet.contains(pay.label) else { return nil }
        return pay
    }

    private var longStatus: CalendarTag? {
        guard let status = item.status, !shortTagSet.contains(status.label) else { return nil }
        return status
    }

    private var epContent: some View {
        HStack(alignment: .top, spacing: AgendaLook.epColumnGap) {
            VStack(alignment: .leading, spacing: 0) {
                Text(CalendarAgenda.clock(item.startsAt, zone: zone)).font(.footnote.weight(.bold)).lineLimit(1).fixedSize(horizontal: true, vertical: false)
                Text(CalendarAgenda.clock(item.endsAt, zone: zone)).font(.footnote).foregroundStyle(EP.readable).lineLimit(1).fixedSize(horizontal: true, vertical: false)
            }
            .monospacedDigit()
            .frame(minWidth: AgendaLook.epTimeColumn, alignment: .leading)
            Image(systemName: KindStyle(item.kind).icon)
                .font(.footnote.weight(.semibold))
                .foregroundStyle(EP.green)
                .frame(width: AgendaLook.epIconColumn, height: AgendaLook.epIconColumn)
                .background(EP.tintMint, in: Circle())
                .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 0) {
                HStack(spacing: 6) {
                    Text(item.title).font(.footnote.weight(.bold)).strikethrough(item.isCancelled).lineLimit(1).truncationMode(.tail)
                    if let pay = rightPay { Text(pay.label).font(.footnote.weight(.bold)).foregroundStyle(EP.readable).fixedSize(horizontal: true, vertical: false) }
                    if let status = rightStatus { Text(status.label).font(.footnote.weight(.bold)).foregroundStyle(item.isCancelled ? EP.red : EP.readable).fixedSize(horizontal: true, vertical: false) }
                }
                if !sub.isEmpty { Text(sub).font(.footnote).foregroundStyle(EP.readable).lineLimit(1).truncationMode(.tail) }
                if let pay = longPay { Text(pay.label).font(.footnote).foregroundStyle(EP.readable).lineLimit(2).truncationMode(.tail).accessibilityIdentifier("calendar.agenda.paylong.\(item.id)") }
                if let status = longStatus { Text(status.label).font(.footnote).foregroundStyle(item.isCancelled ? EP.red : EP.readable).lineLimit(2).truncationMode(.tail) }
                if let waiting = item.waitingTag { Text(waiting).font(.footnote).foregroundStyle(EP.readable).lineLimit(1).truncationMode(.tail).accessibilityIdentifier("calendar.agenda.waiting.\(item.id)") }
                if let zoneNote = item.zoneNote { Text(zoneNote).font(.footnote).foregroundStyle(EP.readable).lineLimit(1).truncationMode(.tail) }
                if let clash = item.clash { Text(clash).font(.footnote.weight(.bold)).foregroundStyle(EP.ink).lineLimit(1).truncationMode(.tail) }
                ForEach(notes, id: \.self) { note in Text(note).font(.footnote.weight(.medium)) }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .agendaRowSurface(slot: CalendarAgenda.slot(item.whose.color), dashed: CalendarAgenda.isDashed(item), cancelled: item.isCancelled, bar: KindStyle.typeColor(item.kind))
        .accessibilityElement(children: .combine)
    }

    private var legacyContent: some View {
        HStack(alignment: .top, spacing: 10) {
            VStack(alignment: .leading, spacing: 0) {
                Text(CalendarAgenda.clock(item.startsAt, zone: zone)).font(.footnote.weight(.bold)).lineLimit(1).fixedSize(horizontal: true, vertical: false)
                Text(CalendarAgenda.clock(item.endsAt, zone: zone)).font(.caption).lineLimit(1).fixedSize(horizontal: true, vertical: false)
            }
            .monospacedDigit()
            .frame(minWidth: AgendaLook.timeColumn, alignment: .leading)
            VStack(alignment: .leading, spacing: 2) {
                HStack(alignment: .top, spacing: 6) {
                    Text(item.title).font(.subheadline.weight(epActive ? .bold : .semibold)).strikethrough(item.isCancelled).lineLimit(1).truncationMode(.tail).frame(maxWidth: .infinity, alignment: .leading)
                    if let pay = item.pay { AgendaPayTag(pay: pay) }
                }
                if !sub.isEmpty { Text(sub).font(.caption).foregroundStyle(subColor).lineLimit(1).truncationMode(.tail) }
                if let zoneNote = item.zoneNote { Text(zoneNote).font(.caption).foregroundStyle(subColor) }
                if let status = item.status, epActive || !item.isCancelled { Text(status.label).font(.caption.weight(.medium)) }
                if let clash = item.clash { Text(clash).font(.caption.weight(epActive ? .bold : .semibold)).foregroundStyle(clashColor) }
                ForEach(notes, id: \.self) { note in Text(note).font(.caption.weight(.medium)) }
            }
        }
        .agendaRowSurface(slot: CalendarAgenda.slot(item.whose.color), dashed: CalendarAgenda.isDashed(item), cancelled: item.isCancelled, bar: KindStyle.typeColor(item.kind))
        .accessibilityElement(children: .combine)
    }
}

struct AgendaEmpty: View {
    let empty: CalendarListEmpty
    @Environment(\.epActive) private var epActive
    @Environment(Navigator.self) private var navigator
    @Environment(SessionStore.self) private var session

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(empty.text).font(.headline)
            let link = AppLink.parse(empty.action.path)
            if case .web = link {
                EmptyView()
            } else {
                let open = { navigator.open(link, isProvider: session.account?.isProvider ?? false) }
                if epActive {
                    Button(action: open) { Text(empty.action.label) }
                        .buttonStyle(EPButtonStyle(role: .primary, fillsWidth: false))
                } else {
                    Button(action: open) { Text(empty.action.label).frame(minHeight: AgendaLook.target) }
                        .buttonStyle(.borderedProminent)
                }
            }
        }
        .padding(.vertical, 6)
        .accessibilityIdentifier("calendar.agenda.empty")
    }
}

struct SeriesCard: View {
    let group: SeriesGroup
    @Environment(SessionStore.self) private var session
    @Environment(Toasts.self) private var toasts
    @State private var answering = false
    @State private var checkoutPage: HostedPage?
    @State private var paySheet = false
    @State private var filledInfo: FilledUpInfo? = nil
    @State private var filledShown = false

    private var series: CalendarListSeries { group.series }
    private var rep: CalendarListItem { group.rep }

    private var venue: String {
        [rep.place, rep.who].compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: " · ")
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            Text("Invitation")
                .font(.caption2.weight(.semibold))
                .foregroundStyle(EP.green)
                .padding(.horizontal, 8)
                .padding(.vertical, 3)
                .background(EP.white, in: RoundedRectangle(cornerRadius: 8))
                .overlay(RoundedRectangle(cornerRadius: 8).strokeBorder(EP.sage, lineWidth: 1))
                .accessibilityIdentifier("calendar.series.pill.\(series.offeringId)")
            Text(rep.title).font(.footnote.weight(.bold)).lineLimit(1).truncationMode(.tail)
            Text(series.label).font(.footnote).foregroundStyle(EP.readable).lineLimit(2).truncationMode(.tail)
            if !venue.isEmpty { Text(venue).font(.footnote).foregroundStyle(EP.readable).lineLimit(1).truncationMode(.tail).frame(maxWidth: .infinity, alignment: .leading) }
            Text(series.priceText).font(.footnote.weight(.semibold)).foregroundStyle(EP.ink)
                .accessibilityIdentifier("calendar.series.price.\(series.offeringId)")
            HStack(spacing: 12) {
                Button { Task { await acceptTapped() } } label: {
                    Text("Accept")
                        .font(.subheadline.weight(.semibold))
                        .frame(maxWidth: .infinity, minHeight: 44)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .foregroundStyle(Color.white)
                .background(EP.green, in: RoundedRectangle(cornerRadius: 10))
                .disabled(answering)
                .accessibilityIdentifier("calendar.series.accept.\(series.offeringId)")
                .checkoutSession($checkoutPage) { _ in }
                .sheet(isPresented: $paySheet) {
                    SeriesPaySheet(series: series, title: rep.title)
                }
                .sheet(isPresented: $filledShown) {
                    if let info = filledInfo {
                        FilledUpSheet(info: info)
                    }
                }
                Button { Task { await declineSeries() } } label: {
                    Text("Decline")
                        .font(.subheadline.weight(.semibold))
                        .frame(minHeight: 44)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .foregroundStyle(EP.green)
                .disabled(answering)
                .accessibilityIdentifier("calendar.series.decline.\(series.offeringId)")
            }
        }
        .padding(12)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(EP.tintMint, in: RoundedRectangle(cornerRadius: 12))
        .overlay(RoundedRectangle(cornerRadius: 12).strokeBorder(EP.sage, lineWidth: 1))
        .accessibilityIdentifier("calendar.series.card.\(series.offeringId)")
    }

    private func acceptTapped() async {
        if series.priced {
            paySheet = true
        } else {
            await acceptSeries()
        }
    }

    private func acceptSeries() async {
        answering = true
        defer { answering = false }
        do throws(APIError) {
            let accepted = try await session.api.run(.bookingsAcceptInvite, AcceptInviteInput(bookingId: series.firstBookingId, token: nil, allInSeries: true))
            session.dataChanged()
            if let url = accepted.checkoutUrl {
                checkoutPage = HostedPage(url: url)
            } else if let filled = accepted.filledUp, filled > 0 {
                filledInfo = FilledUpInfo(position: nil, count: filled, refunded: false)
                filledShown = true
            } else {
                toasts.success("Done.")
            }
        } catch {
            if error.reason == "session_full" {
                await showFilled(bookingId: series.firstBookingId, position: error.detailNumber("waitlistPosition"))
                return
            }
            session.handle(error)
            toasts.warn(PackPay.bookingRefusal(error), seconds: 6)
        }
    }

    private func showFilled(bookingId: String, position: Int?) async {
        let detail = try? await session.api.run(.bookingsGet, BookingInput(bookingId: bookingId))
        let refunded = detail?.booking.paymentStatus == "refunded"
        session.dataChanged()
        filledInfo = FilledUpInfo(position: position, count: 0, refunded: refunded)
        filledShown = true
    }

    private func declineSeries() async {
        answering = true
        defer { answering = false }
        let declined: Ignored? = await perform(session, toasts, refresh: true) { () async throws(APIError) in
            try await session.api.run(.bookingsDeclineInvite, BookingInput(bookingId: series.firstBookingId, allInSeries: true)) }
        if declined != nil {
            toasts.success("Done.")
        }
    }
}

struct SingleInviteCard: View {
    let item: CalendarListItem
    @Environment(SessionStore.self) private var session
    @Environment(Toasts.self) private var toasts
    @State private var answering = false
    @State private var checkoutPage: HostedPage?
    @State private var paySheet = false
    @State private var filledInfo: FilledUpInfo? = nil
    @State private var filledShown = false

    private var bookingId: String { item.link.bookingId ?? item.id }
    private var priced: Bool { (item.priceCents ?? 0) > 0 }
    private var timeRange: String {
        CalendarAgenda.clock(item.startsAt, zone: item.timezone) + " – " + CalendarAgenda.clock(item.endsAt, zone: item.timezone)
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            Text("Invitation")
                .font(.caption2.weight(.semibold))
                .foregroundStyle(EP.green)
                .padding(.horizontal, 8)
                .padding(.vertical, 3)
                .background(EP.white, in: RoundedRectangle(cornerRadius: 8))
                .overlay(RoundedRectangle(cornerRadius: 8).strokeBorder(EP.sage, lineWidth: 1))
                .accessibilityIdentifier("calendar.single.pill.\(item.id)")
            Text(item.title).font(.footnote.weight(.bold)).lineLimit(1).truncationMode(.tail)
            Text(timeRange).font(.footnote).foregroundStyle(EP.readable).lineLimit(1).truncationMode(.tail)
            if let place = item.place, !place.isEmpty {
                Text(place).font(.footnote).foregroundStyle(EP.readable).lineLimit(2).truncationMode(.tail).frame(maxWidth: .infinity, alignment: .leading)
            }
            Text(priced ? VamoFormat.money(item.priceCents ?? 0) : "Free").font(.footnote.weight(.semibold)).foregroundStyle(EP.ink)
                .accessibilityIdentifier("calendar.single.price.\(item.id)")
            HStack(spacing: 12) {
                Button { Task { await acceptTapped() } } label: {
                    Text("Accept")
                        .font(.subheadline.weight(.semibold))
                        .frame(maxWidth: .infinity, minHeight: 44)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .foregroundStyle(Color.white)
                .background(EP.green, in: RoundedRectangle(cornerRadius: 10))
                .disabled(answering)
                .accessibilityIdentifier("calendar.single.accept.\(item.id)")
                .checkoutSession($checkoutPage) { _ in }
                .sheet(isPresented: $paySheet) {
                    SeriesPaySheet(bookingId: bookingId, offerTag: item.id, subtitle: timeRange, fallbackPrice: VamoFormat.money(item.priceCents ?? 0), title: item.title)
                }
                .sheet(isPresented: $filledShown) {
                    if let info = filledInfo {
                        FilledUpSheet(info: info)
                    }
                }
                Button { Task { await declineSingle() } } label: {
                    Text("Decline")
                        .font(.subheadline.weight(.semibold))
                        .frame(minHeight: 44)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .foregroundStyle(EP.green)
                .disabled(answering)
                .accessibilityIdentifier("calendar.single.decline.\(item.id)")
            }
        }
        .padding(12)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(EP.tintMint, in: RoundedRectangle(cornerRadius: 12))
        .overlay(RoundedRectangle(cornerRadius: 12).strokeBorder(EP.sage, lineWidth: 1))
        .accessibilityIdentifier("calendar.single.card.\(item.id)")
    }

    private func acceptTapped() async {
        if priced {
            paySheet = true
        } else {
            await acceptSingle()
        }
    }

    private func acceptSingle() async {
        answering = true
        defer { answering = false }
        do throws(APIError) {
            let accepted = try await session.api.run(.bookingsAcceptInvite, AcceptInviteInput(bookingId: bookingId, token: nil, allInSeries: false))
            session.dataChanged()
            if let url = accepted.checkoutUrl {
                checkoutPage = HostedPage(url: url)
            } else if let filled = accepted.filledUp, filled > 0 {
                filledInfo = FilledUpInfo(position: nil, count: filled, refunded: false)
                filledShown = true
            } else {
                toasts.success("Done.")
            }
        } catch {
            if error.reason == "session_full" {
                await showFilled(bookingId: bookingId, position: error.detailNumber("waitlistPosition"))
                return
            }
            session.handle(error)
            toasts.warn(PackPay.bookingRefusal(error), seconds: 6)
        }
    }

    private func showFilled(bookingId: String, position: Int?) async {
        let detail = try? await session.api.run(.bookingsGet, BookingInput(bookingId: bookingId))
        let refunded = detail?.booking.paymentStatus == "refunded"
        session.dataChanged()
        filledInfo = FilledUpInfo(position: position, count: 0, refunded: refunded)
        filledShown = true
    }

    private func declineSingle() async {
        answering = true
        defer { answering = false }
        let declined: Ignored? = await perform(session, toasts, refresh: true) { () async throws(APIError) in
            try await session.api.run(.bookingsDeclineInvite, BookingInput(bookingId: bookingId)) }
        if declined != nil {
            toasts.success("Done.")
        }
    }
}

struct SeriesPaySheet: View {
    let bookingId: String
    let offerTag: String
    let subtitle: String
    let fallbackPrice: String
    let title: String

    init(series: CalendarListSeries, title: String) {
        bookingId = series.firstBookingId
        offerTag = series.offeringId
        subtitle = series.label
        fallbackPrice = series.priceText
        self.title = title
    }

    init(bookingId: String, offerTag: String, subtitle: String, fallbackPrice: String, title: String) {
        self.bookingId = bookingId
        self.offerTag = offerTag
        self.subtitle = subtitle
        self.fallbackPrice = fallbackPrice
        self.title = title
    }
    @Environment(SessionStore.self) private var session
    @Environment(Toasts.self) private var toasts
    @Environment(\.dismiss) private var dismiss
    @State private var detail: BookingDetail?
    @State private var method: PayMethod?
    @State private var answering = false
    @State private var checkoutPage: HostedPage?
    @State private var loaded = false
    @State private var filledInfo: FilledUpInfo? = nil
    @State private var filledShown = false

    private var options: [PayOption] { detail?.invite?.payOptions ?? [] }
    private var chosen: PayOption? { options.count == 1 ? options[0] : options.first { $0.method == method } }

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            Text(title).font(.headline).lineLimit(1).truncationMode(.tail)
            Text(subtitle).font(.footnote).foregroundStyle(EP.readable).lineLimit(2).truncationMode(.tail)
            if options.count > 1 {
                PayOptionPicker(options: options, selection: Binding { method ?? "" } set: { method = $0 })
                    .accessibilityIdentifier("calendar.series.payoptions.\(offerTag)")
            }
            if let chosen {
                if chosen.method == "card", chosen.processingFeeCents > 0 {
                    Text("Card fee \(VamoFormat.money(chosen.processingFeeCents))").font(.caption).foregroundStyle(SagePaint.secondaryText).frame(maxWidth: .infinity, alignment: .leading)
                }
                Text("Total \(VamoFormat.money(chosen.totalCents))").font(.subheadline.weight(.semibold)).frame(maxWidth: .infinity, alignment: .leading)
                    .accessibilityIdentifier("calendar.series.total.\(offerTag)")
            } else {
                Text(fallbackPrice).font(.subheadline.weight(.semibold)).frame(maxWidth: .infinity, alignment: .leading)
            }
            if loaded, options.isEmpty {
                Text("Couldn't load payment options. Try again later.").font(.footnote).foregroundStyle(SagePaint.secondaryText).frame(maxWidth: .infinity, alignment: .leading)
                Button { Task { detail = nil; loaded = false; await load() } } label: {
                    Text("Retry")
                        .font(.subheadline.weight(.semibold))
                        .frame(maxWidth: .infinity, minHeight: 44)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .foregroundStyle(EP.green)
                .accessibilityIdentifier("calendar.series.retry.\(offerTag)")
            }
            Button { Task { await confirm() } } label: {
                Text("Accept")
                    .font(.subheadline.weight(.semibold))
                    .frame(maxWidth: .infinity, minHeight: 44)
                    .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .foregroundStyle(Color.white)
            .background(EP.green, in: RoundedRectangle(cornerRadius: 10))
            .disabled(answering || chosen == nil)
            .accessibilityIdentifier("calendar.series.confirm.\(offerTag)")
            .checkoutSession($checkoutPage) { _ in }
            .sheet(isPresented: $filledShown) {
                if let info = filledInfo {
                    FilledUpSheet(info: info)
                }
            }
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 20)
        .presentationDetents([.medium])
        .task { await load() }
    }

    private func load() async {
        guard detail == nil else { return }
        detail = try? await session.api.run(.bookingsGet, BookingInput(bookingId: bookingId))
        if method == nil {
            method = detail?.invite?.preferredMethod.flatMap { m in options.contains { $0.method == m } ? m : nil }
        }
        loaded = true
    }

    private func confirm() async {
        answering = true
        defer { answering = false }
        let captured = checkoutScope(session)
        do throws(APIError) {
            let accepted = try await session.api.run(.bookingsAcceptInvite, AcceptInviteInput(bookingId: bookingId, token: nil, allInSeries: true, method: chosen?.method))
            session.dataChanged()
            if let url = accepted.checkoutUrl {
                checkoutPage = HostedPage.booking(url: url, bookingId: bookingId, capturedViewer: captured, session: session)
            } else if let filled = accepted.filledUp, filled > 0 {
                filledInfo = FilledUpInfo(position: nil, count: filled, refunded: false)
                filledShown = true
            } else {
                dismiss()
                toasts.success("Done.")
            }
        } catch {
            if error.reason == "session_full" {
                await showFilled(bookingId: bookingId, position: error.detailNumber("waitlistPosition"))
                return
            }
            session.handle(error)
            toasts.warn(PackPay.bookingRefusal(error), seconds: 6)
        }
    }

    private func showFilled(bookingId: String, position: Int?) async {
        let detail = try? await session.api.run(.bookingsGet, BookingInput(bookingId: bookingId))
        let refunded = detail?.booking.paymentStatus == "refunded"
        session.dataChanged()
        filledInfo = FilledUpInfo(position: position, count: 0, refunded: refunded)
        filledShown = true
    }
}

struct SeriesPendingRow: View {
    let item: CalendarListItem
    let zone: String
    @Environment(Navigator.self) private var navigator
    @Environment(SessionStore.self) private var session

    private var sub: String {
        [item.place, item.who].compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: " · ")
    }

    var body: some View {
        if let route = item.route {
            Button { navigator.open(route, isProvider: session.account?.isProvider ?? false) } label: { content }
                .buttonStyle(.plain)
                .accessibilityIdentifier("calendar.agenda.pending.\(item.id)")
        } else {
            content.accessibilityIdentifier("calendar.agenda.pending.\(item.id)")
        }
    }

    private var content: some View {
        HStack(alignment: .top, spacing: AgendaLook.epColumnGap) {
            Text(CalendarAgenda.clock(item.startsAt, zone: zone)).font(.footnote.weight(.bold)).lineLimit(1).fixedSize(horizontal: true, vertical: false)
                .frame(minWidth: AgendaLook.epTimeColumn, alignment: .leading)
            VStack(alignment: .leading, spacing: 0) {
                HStack(spacing: 6) {
                    Text(item.title).font(.footnote.weight(.bold)).lineLimit(1).truncationMode(.tail)
                    Text("Pending").font(.footnote.weight(.bold)).foregroundStyle(EP.readable).fixedSize(horizontal: true, vertical: false)
                    Text("Reply in To do").font(.caption).foregroundStyle(EP.readable).fixedSize(horizontal: true, vertical: false)
                }
                if !sub.isEmpty { Text(sub).font(.footnote).foregroundStyle(EP.readable).lineLimit(1).truncationMode(.tail) }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .monospacedDigit()
        .opacity(0.6)
        .agendaRowSurface(slot: CalendarAgenda.slot(item.whose.color), dashed: true, cancelled: false, bar: KindStyle.typeColor(item.kind))
        .accessibilityElement(children: .combine)
    }
}

struct AgendaSections: View {
    let scope: CalendarAgendaScope
    let selected: String
    let zone: String
    let notes: [String: [String]]
    var rowBottomPad: CGFloat = 0
    var typeFilter: CalendarTypeFilter = .all
    var showLater = false
    var loadingMore = false
    var onShowLater: (() -> Void)? = nil
    var extraDays = 0
    var through: String? = nil
    @Environment(\.colorScheme) private var scheme
    @Environment(\.epActive) private var epActive

    var body: some View {
        if let empty = scope.empty {
            AgendaEmpty(empty: empty).listRowSeparator(.hidden)
        } else {
            let visible = scope.visibleItems(selected, matching: typeFilter)
            let days = CalendarAgenda.agenda(visible, today: scope.today, extraDays: extraDays, through: through)
            ForEach(Array(days.enumerated()), id: \.element.id) { index, day in
                Section {
                    if day.emptyToday {
                        Text(CalendarAgenda.nothingToday).font(.subheadline).foregroundStyle(epActive ? EP.ink : AgendaLook.sub(scheme == .light)).listRowSeparator(.hidden)
                    } else {
                        ForEach(day.items) { item in
                            Group {
                                if item.series != nil || CalendarAgenda.isSingleInvite(item) {
                                    SeriesPendingRow(item: item, zone: zone)
                                } else {
                                    AgendaRow(item: item, zone: zone, notes: notes[item.id] ?? [])
                                }
                            }
                            .listRowInsets(EdgeInsets(top: epActive ? 0 : 4, leading: 16, bottom: epActive ? rowBottomPad : 4, trailing: 16))
                            .listRowSeparator(.hidden)
                            .listRowBackground(Color.clear)
                        }
                    }
                } header: { SageCopy {
                    if epActive {
                        Text(day.title).font(.footnote.weight(.bold)).foregroundStyle(EP.ink).textCase(nil).accessibilityAddTraits(.isHeader)
                            .frame(maxWidth: .infinity, alignment: .leading).padding(.top, 0).padding(.bottom, index == 0 ? -8 : 0).background(EP.white)
                    } else {
                        Text(day.title).font(.subheadline.weight(.semibold)).textCase(nil).accessibilityAddTraits(.isHeader)
                    }
                } }
                .id("agenda.section.\(index)")
            }
            if showLater, let more = onShowLater {
                Button { more() } label: { showLaterContent }
                    .buttonStyle(.plain)
                    .accessibilityLabel(loadingMore ? "Loading more" : "Show later")
                    .accessibilityIdentifier("agenda.showLater")
                    .disabled(loadingMore)
                    .listRowInsets(EdgeInsets(top: epActive ? 0 : 4, leading: 16, bottom: epActive ? rowBottomPad : 4, trailing: 16))
                    .listRowSeparator(.hidden)
                    .listRowBackground(Color.clear)
            }
        }
    }

    @ViewBuilder
    private var showLaterContent: some View {
        if epActive { epLater } else { legacyLater }
    }

    private var epLater: some View {
        HStack(alignment: .top, spacing: AgendaLook.epColumnGap) {
            Color.clear.frame(minWidth: AgendaLook.epTimeColumn)
            Text("Show later").font(.footnote.weight(.bold)).lineLimit(1)
            Spacer(minLength: 8)
            if loadingMore {
                ProgressView().accessibilityHidden(true)
            } else {
                Image(systemName: "chevron.down").font(.footnote.weight(.semibold)).foregroundStyle(EP.readable).accessibilityHidden(true)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .agendaRowSurface(slot: 0, dashed: false, cancelled: false)
    }

    private var legacyLater: some View {
        HStack(alignment: .top, spacing: 10) {
            Color.clear.frame(minWidth: AgendaLook.timeColumn)
            Text("Show later").font(.subheadline.weight(.semibold)).lineLimit(1).frame(maxWidth: .infinity, alignment: .leading)
            if loadingMore {
                ProgressView().accessibilityHidden(true)
            } else {
                Image(systemName: "chevron.down").font(.subheadline.weight(.semibold)).foregroundStyle(AgendaLook.sub(scheme == .light)).accessibilityHidden(true)
            }
        }
        .agendaRowSurface(slot: 0, dashed: false, cancelled: false)
    }
}

struct AgendaMonthView: View {
    let model: CalendarMonthModel
    let today: String
    let anchor: String
    let onMove: (String) -> Void
    let onDate: (String) -> Void
    var onToday: (() -> Void)? = nil
    var selectedDay: String? = nil
    var onClearDay: (() -> Void)? = nil
    var part = Part.all
    @Environment(\.colorScheme) private var scheme
    @Environment(\.epActive) private var epActive

    enum Part { case all, header, grid }

    private var light: Bool { scheme == .light }
    private let columns = Array(repeating: GridItem(.flexible(), spacing: 2), count: 7)
    private let weekdays = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]

    private func dot(_ slot: Int) -> Color {
        guard epActive else { return AgendaLook.dotColor(slot, light: light) }
        return EP.sage
    }

    private func markDot(_ kind: String, slot: Int) -> Color {
        guard epActive else { return AgendaLook.dotColor(slot, light: light) }
        return KindStyle.typeColor(kind) ?? EP.sage
    }

    private func markKind(at index: Int, in cell: CalendarMonthCell) -> String {
        guard index < cell.markKinds.count else { return "" }
        return cell.markKinds[index]
    }
    private var cellHeight: CGFloat { epActive ? 52 : AgendaLook.target }

    var body: some View {
        VStack(spacing: 8) {
            if part != .grid { header }
            if part != .header { grid }
        }
        .padding(.horizontal, part == .header ? 0 : 16)
        .padding(.vertical, part == .all ? 8 : 0)
    }

    private var grid: some View {
        VStack(spacing: 8) {
            LazyVGrid(columns: columns, spacing: 2) {
                ForEach(weekdays, id: \.self) { day in
                    Text(day).font(epActive ? Font.caption2 : Font.caption.weight(.semibold)).foregroundStyle(epActive ? EP.readable : AgendaLook.sub(light)).frame(maxWidth: .infinity, minHeight: 24).accessibilityHidden(true)
                }
                ForEach(Array(model.weeks.joined().enumerated()), id: \.offset) { _, cell in
                    if let cell { dayCell(cell) } else { Color.clear.frame(minHeight: cellHeight).accessibilityHidden(true) }
                }
            }
            .accessibilityElement(children: .contain)
            .accessibilityLabel(model.title)
        }
        .padding(.top, part == .grid ? 8 : 0)
    }

    private var header: some View {
        let previous = CalendarAgenda.previousMonth(anchor)
        let next = CalendarAgenda.nextMonth(anchor)
        return HStack(spacing: 4) {
            if CalendarAgenda.inRange(previous, today: today) {
                Button { onMove(previous) } label: { Image(systemName: "chevron.left").frame(width: AgendaLook.target, height: AgendaLook.target).contentShape(Rectangle()) }
                    .accessibilityLabel("Earlier")
                    .accessibilityIdentifier("calendar.month.previous")
            } else {
                Button {} label: { Image(systemName: "chevron.left").frame(width: AgendaLook.target, height: AgendaLook.target).contentShape(Rectangle()) }
                    .buttonStyle(.plain)
                    .disabled(true)
                    .opacity(0.3)
                    .accessibilityLabel("Earlier, not available")
                    .accessibilityIdentifier("calendar.month.previous")
            }
            Spacer(minLength: 0)
            if selectedDay != nil, let clear = onClearDay {
                Button { clear() } label: {
                    HStack(spacing: 2) {
                        Text(model.title).font(.headline)
                        Image(systemName: "chevron.down").font(.caption.weight(.semibold)).accessibilityHidden(true)
                    }
                }
                .accessibilityLabel("Back to \(model.title)")
                .accessibilityIdentifier("calendar.month.clearDay")
            } else {
                Text(model.title).font(.headline).accessibilityAddTraits(.isHeader).accessibilityIdentifier("calendar.month.title")
            }
            Spacer(minLength: 0)
            Button { if let onToday { onToday() } else { onMove(today) } } label: { Text("Today").font(.subheadline.weight(.semibold)).frame(minHeight: AgendaLook.target).padding(.horizontal, 8).contentShape(Rectangle()) }
                .accessibilityIdentifier("calendar.month.today")
            if CalendarAgenda.inRange(next, today: today) {
                Button { onMove(next) } label: { Image(systemName: "chevron.right").frame(width: AgendaLook.target, height: AgendaLook.target).contentShape(Rectangle()) }
                    .accessibilityLabel("Later")
                    .accessibilityIdentifier("calendar.month.next")
            } else {
                Button {} label: { Image(systemName: "chevron.right").frame(width: AgendaLook.target, height: AgendaLook.target).contentShape(Rectangle()) }
                    .buttonStyle(.plain)
                    .disabled(true)
                    .opacity(0.3)
                    .accessibilityLabel("Later, not available")
                    .accessibilityIdentifier("calendar.month.next")
            }
        }
        .tint(epActive ? nil : (light ? CalendarPalette.accent : nil))
    }

    private func dayCell(_ cell: CalendarMonthCell) -> some View {
        Button { onDate(cell.date) } label: {
            VStack(spacing: epActive ? 4 : 2) {
                Text("\(cell.day)").font(epActive ? Font.footnote.weight(cell.isToday ? .semibold : .regular) : Font.subheadline.weight(cell.isToday ? .bold : .regular))
                HStack(spacing: 2) {
                    ForEach(Array(cell.marks.enumerated()), id: \.offset) { index, slot in
                        Circle().fill(markDot(markKind(at: index, in: cell), slot: slot)).frame(width: AgendaLook.dot, height: AgendaLook.dot)                    }
                }
                .frame(height: AgendaLook.dot)
                .accessibilityHidden(true)
            }
            .foregroundStyle(epActive ? (cell.isToday ? EP.green : EP.ink) : (cell.isToday ? (light ? CalendarPalette.accent : Color.accentColor) : (light ? CalendarPalette.ink : Color.primary)))
            .padding(.vertical, epActive ? 4 : 0)
            .frame(maxWidth: .infinity, minHeight: cellHeight)
            .background(epActive ? (cell.isToday ? EP.tintMint : Color.clear) : (cell.isToday ? (light ? CalendarPalette.tint : Color.accentColor.opacity(0.15)) : Color.clear), in: RoundedRectangle(cornerRadius: 8))
            .overlay { if cell.date == selectedDay { RoundedRectangle(cornerRadius: 8).strokeBorder(epActive ? EP.green : (light ? CalendarPalette.accent : Color.accentColor), lineWidth: 2).accessibilityHidden(true) } }
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(label(cell))
        .accessibilityIdentifier("calendar.month.cell.\(cell.date)")
    }

    private func label(_ cell: CalendarMonthCell) -> String {
        var parts = [CalendarAgenda.label(cell.date)]
        if cell.isToday { parts.append("today") }
        if cell.itemCount > 0 { parts.append(cell.itemCount == 1 ? "1 item" : "\(cell.itemCount) items") }
        return parts.joined(separator: ", ")
    }
}

struct MonthDayDetails: View {
    let date: String
    let items: [CalendarListItem]
    let zone: String
    let today: String
    @Environment(\.colorScheme) private var scheme
    @Environment(\.epActive) private var epActive

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(CalendarAgenda.title(date, today: today)).font(.subheadline.weight(.semibold)).textCase(nil).accessibilityAddTraits(.isHeader)
                .foregroundStyle(epActive ? EP.ink : (scheme == .light ? CalendarPalette.ink : Color.primary))
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(.horizontal, 16)
            if items.isEmpty {
                Text(CalendarReadOnlyCopy.nothingOnDay).font(.subheadline).foregroundStyle(epActive ? EP.readable : AgendaLook.sub(scheme == .light)).frame(maxWidth: .infinity, alignment: .leading)
                    .padding(.horizontal, 16)
                    .accessibilityIdentifier("calendar.month.day.empty")
            }
            ForEach(items) { item in
                Group {
                    if item.series != nil {
                        SeriesPendingRow(item: item, zone: zone)
                    } else {
                        AgendaRow(item: item, zone: zone, notes: [])
                    }
                }
                .padding(.horizontal, 16)
            }
        }
        .padding(.vertical, 8)
        .accessibilityIdentifier("calendar.month.day.\(date)")
    }
}

struct CalendarViewSwitch: View {
    @Binding var selection: CalendarViewTab
    @Environment(\.colorScheme) private var scheme

    var body: some View {
        HStack(spacing: 0) {
            ForEach(CalendarViewTab.allCases, id: \.self) { tab in
                Button { selection = tab } label: { Text(tab.label).agendaTabLook(selected: selection == tab) }
                    .buttonStyle(.plain)
                    .accessibilityAddTraits(selection == tab ? .isSelected : [])
                    .accessibilityIdentifier("calendar.view.\(tab.rawValue)")
            }
        }
        .background(.bar)
        .overlay(alignment: .bottom) {
            Rectangle().fill(scheme == .light ? CalendarPalette.line : Color(.separator)).frame(height: 1).accessibilityHidden(true)
        }
        .accessibilityElement(children: .contain)
        .accessibilityLabel("View")
        .accessibilityIdentifier("calendar.view")
    }
}

struct CoachAgendaHost: View {
    enum Mode: Equatable { case list, month }

    let mode: Mode
    @Binding var choice: CalendarChipChoice
    @Binding var monthDate: String?
    var monthDay: Binding<String?> = .constant(nil)
    let onDate: (String) -> Void
    var scrollToken: Int = 0
    var onToday: (() -> Void)? = nil
    var typeFilter: Binding<CalendarTypeFilter> = .constant(.all)

    @Environment(SessionStore.self) private var session
    @Environment(\.scenePhase) private var scenePhase
    @State private var read = ScopedRead<Snapshot>()
    @State private var loadError: APIError?
    @State private var extraDays = 0
    @State private var loadingMore = false

    struct Snapshot: Sendable {
        let mode: Mode
        let month: String
        let zone: String
        let through: String
        let result: CalendarListResult
    }

    private struct LoadKey: Equatable {
        let viewer: String?
        let mode: Mode
        let month: String?
        let version: Int
        let extraDays: Int
    }

    private var loadKey: LoadKey {
        LoadKey(viewer: checkoutScope(session), mode: mode, month: mode == .month ? monthDate : nil, version: session.dataVersion, extraDays: extraDays)
    }

    private func matches(_ snapshot: Snapshot) -> Bool {
        snapshot.mode == mode && (mode == .list || monthDate == nil || snapshot.month == monthDate)
    }

    var body: some View {
        let viewer = checkoutScope(session)
        Group {
            if let snapshot = read.visible(for: viewer), matches(snapshot) {
                content(snapshot, viewer: viewer ?? "")
            } else if let loadError {
                EPSheet {
                    VStack(spacing: 8) {
                        Text(loadError.message).font(.subheadline).multilineTextAlignment(.center)
                        Button("Try again") { Task { await load(loadKey) } }.buttonStyle(EPButtonStyle(role: .primary, fillsWidth: false))
                    }
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
                    .padding()
                }
                .accessibilityIdentifier("calendar.agenda.error")
            } else {
                EPSheet { ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity).accessibilityLabel("Loading").accessibilityIdentifier("calendar.agenda.loading") }
            }
        }
        .task(id: loadKey) { await load(loadKey) }
        .onChange(of: scenePhase) { _, phase in if phase == .active { Task { await load(loadKey) } } }
    }

    @ViewBuilder private func content(_ snapshot: Snapshot, viewer: String) -> some View {
        let scope = CalendarAgendaScope(snapshot.result, viewer: viewer)
        let selected = choice.selected(in: scope)
        let month = CalendarAgenda.month(snapshot.month, today: scope.today, items: scope.visibleItems(selected), zone: snapshot.zone)
        switch mode {
        case .list:
            VStack(spacing: 0) {
                if scope.chips.count > 1 {
                    EPGreenRegion(content: { AgendaChipBar(scope: scope, choice: $choice, typeFilter: typeFilter) }, bottomPadding: 12)
                        .padding(.top, EmeraldPearl.Geometry.controlsGap)
                        .overlay(alignment: .bottom) {
                            Rectangle()
                                .fill(EP.hairline)
                                .frame(height: 1)
                                .accessibilityHidden(true)
                        }
                }
                EPSheet {
                    ScrollViewReader { proxy in
                        List {
                            AgendaSections(scope: scope, selected: selected, zone: snapshot.zone, notes: [:], rowBottomPad: 15, typeFilter: typeFilter.wrappedValue, showLater: CalendarAgenda.canShowLater(through: snapshot.through, today: scope.today), loadingMore: loadingMore, onShowLater: { extraDays += CalendarAgenda.laterSpan; loadingMore = true }, extraDays: extraDays, through: snapshot.through)
                        }
                        .listStyle(.plain)
                        .padding(.top, -16)
                        .refreshable { await load(loadKey) }
                        .onChange(of: scrollToken) { _, _ in
                            if !scope.visibleItems(selected).isEmpty {
                                proxy.scrollTo("agenda.section.0", anchor: .top)
                            }
                        }
                    }
                }
            }
        case .month:
            VStack(spacing: 0) {
                EPGreenRegion(content: {
                    VStack(alignment: .leading, spacing: 8) {
                        AgendaChipBar(scope: scope, choice: $choice)
                        AgendaMonthView(model: month, today: scope.today, anchor: snapshot.month, onMove: { monthDate = $0 }, onDate: onDate, onToday: onToday, part: .header)
                    }
                }, bottomPadding: 10)
                .padding(.top, EmeraldPearl.Geometry.controlsGap)
                .overlay(alignment: .bottom) {
                    Rectangle()
                        .fill(EP.hairline)
                        .frame(height: 1)
                        .accessibilityHidden(true)
                }
                EPSheet {
                    ScrollView {
                        AgendaMonthView(model: month, today: scope.today, anchor: snapshot.month, onMove: { monthDay.wrappedValue = nil; monthDate = $0 }, onDate: { tapped in monthDay.wrappedValue = (monthDay.wrappedValue == tapped ? nil : tapped) }, onToday: onToday, selectedDay: monthDay.wrappedValue, onClearDay: { monthDay.wrappedValue = nil }, part: .grid)
                        if let day = monthDay.wrappedValue {
                            MonthDayDetails(date: day, items: scope.visibleItems(selected).filter { $0.date == day }, zone: snapshot.zone, today: scope.today)
                        }
                    }
                    .refreshable { await load(loadKey) }
                }
            }
        }
    }

    private func load(_ key: LoadKey) async {
        let ticket = read.begin(for: key.viewer)
        loadError = nil
        do throws(APIError) {
            let day = CalendarDates.phoneToday
            let proof = try await session.api.run(.calendarDays, DateRangeInput(from: day, to: day))
            let anchor = key.month ?? proof.today
            let input: CalendarListInput?
            switch key.mode {
            case .list: input = CalendarAgenda.agendaInput(today: proof.today, zone: proof.timezone, extraDays: key.extraDays)
            case .month: input = CalendarAgenda.monthInput(date: anchor, zone: proof.timezone)
            }
            guard let input else { throw APIError(code: "client", message: "Can’t read this calendar’s dates.", status: 0) }
            let result = try await session.api.run(.calendarList, input)
            read.finish(ticket, with: Snapshot(mode: key.mode, month: CalendarAgenda.monthStart(anchor), zone: proof.timezone, through: input.to, result: result), startedFor: key.viewer, current: checkoutScope(session))
        } catch {
            if Task.isCancelled { return }
            session.handle(error)
            if read.owns(ticket, startedFor: key.viewer, current: checkoutScope(session)) { loadError = error }
        }
        if key.extraDays == extraDays { loadingMore = false }
    }
}
