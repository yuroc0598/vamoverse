import SwiftUI
import VamoKit

struct PickTimeSheet: View {
    var request: LessonCard
    var courts: [Court]
    var methods: [PayMethod]
    var timezone: String
    var transport: (any PickTimeTransport)? = nil
    var onSent: (() -> Void)? = nil
    @Environment(SessionStore.self) private var session
    @Environment(Toasts.self) private var toasts
    @State private var start = Date()
    @State private var price = ""
    @State private var courtId = ""
    @State private var place = ""
    @State private var filled = false
    @State private var notice: String?
    @State private var clash: String?
    @State private var pending = false

    private var live: any PickTimeTransport { transport ?? LivePickTimeTransport(api: session.api) }
    private var title: String { request.kind == "hitting" ? "New paid hitting" : "New private lesson" }
    private var ends: Date { start.addingTimeInterval(TimeInterval(request.lengthMinutes * 60)) }
    private var day: String { VamoFormat.date(start, timeZone: timezone) }
    private var range: String { WaitPlaceLogic.range(start: start, end: ends, timeZone: timezone) }
    private var priceCents: Int? { MoneyParse.cents(price) }
    private var viewer: String { PickTimeLogic.viewerFirst(request) }

    var body: some View {
        Form {
            Section(header: SageHeader("For")) {
                Text(request.player.forChild ?? request.player.name)
                    .font(.subheadline)
                    .accessibilityIdentifier("picktime.for")
            }
            Section {
                FormDateTimeRow(label: "Date", selection: $start, timeZone: TimeZone(identifier: timezone) ?? .current)
                    .accessibilityIdentifier("picktime.date")
                FormDateTimeRow(label: "Starts", selection: $start, components: [.hourAndMinute], timeZone: TimeZone(identifier: timezone) ?? .current)
                    .accessibilityIdentifier("picktime.time")
                HStack {
                    Text("Length").font(.subheadline)
                    Spacer()
                    Text("\(request.lengthMinutes) min").font(.subheadline.weight(.medium))
                }
                .accessibilityElement(children: .combine)
                .accessibilityIdentifier("picktime.length")
            }
            Section(header: SageHeader("Price ($)")) {
                TextField("90", text: $price)
                    .keyboardType(.decimalPad)
                    .accessibilityIdentifier("picktime.price")
            }
            Section(header: SageHeader("Court")) {
                CourtPicker(courtId: $courtId, place: $place, courts: courts.map(CourtOption.init), scope: "picktime.court")
            }
            Section {
                Text("\(viewer) will see").font(.subheadline.weight(.medium))
                if let cents = priceCents {
                    Text(PickTimeLogic.preview(request: request, day: day, range: range, place: courtName, priceCents: cents))
                        .font(.subheadline)
                        .accessibilityIdentifier("picktime.preview")
                }
                if let notice {
                    Text(notice)
                        .font(.subheadline.weight(.medium))
                        .foregroundStyle(SagePaint.error)
                        .accessibilityIdentifier("picktime.notice")
                }
                if let clashText = clash {
                    Text(PickTimeLogic.busyTitle)
                        .font(.headline)
                        .accessibilityIdentifier("picktime.clashTitle")
                    Text(clashText)
                        .font(.subheadline)
                        .accessibilityIdentifier("picktime.clashBody")
                    HStack {
                        Button { Task { await send(allowOverlap: true) } } label: { Text(pending ? "Sending…" : PickTimeLogic.addAnyway).frame(maxWidth: .infinity) }
                            .buttonStyle(EPProminent())
                            .disabled(pending)
                            .accessibilityIdentifier("picktime.anyway")
                        Button { clash = nil } label: { Text(PickTimeLogic.backAction).frame(maxWidth: .infinity) }
                            .buttonStyle(.bordered)
                            .accessibilityIdentifier("picktime.back")
                    }
                } else {
                    Button { Task { await send(allowOverlap: false) } } label: { Text(pending ? "Sending…" : "Send invite").frame(maxWidth: .infinity, minHeight: 44) }
                        .buttonStyle(EPButtonStyle(role: .primary))
                        .disabled(pending || priceCents == nil)
                        .accessibilityIdentifier("picktime.send")
                }
            }
        }
        .environment(\.timeZone, TimeZone(identifier: timezone) ?? .current)
        .environment(\.calendar, Zoned.calendar(timezone))
        .navigationTitle(title)
        .onAppear {
            guard !filled else { return }
            filled = true
            start = PickTimeLogic.defaultStart(timeZone: timezone, now: Business.now())
            price = VamoFormat.money(request.priceCents)
        }
    }

    private var courtName: String {
        if !place.isEmpty { return place }
        return courts.first { $0.id == courtId }?.name ?? ""
    }

    private func send(allowOverlap: Bool) async {
        guard !pending, let cents = priceCents else { return }
        pending = true
        defer { pending = false }
        var input = PickTimeLogic.input(request: request, start: start, timeZone: timezone, priceCents: cents, courtId: courtId, place: place, methods: methods)
        if allowOverlap { input.allowOverlap = true }
        do throws(APIError) {
            _ = try await live.send(input, key: UUID().uuidString)
            session.dataChanged()
            clash = nil
            notice = nil
            toasts.success(PickTimeLogic.sentToast(request: request, day: day, range: range, priceCents: cents))
            onSent?()
        } catch {
            if error.reason == "clash" {
                if let other = error.clashConflict() {
                    clash = PickTimeLogic.clashBody(other: other, timeZone: timezone)
                } else {
                    clash = error.message
                }
            } else if error.reason == "ends_after_midnight" {
                notice = PickTimeLogic.midnightLine
            } else if error.reason == "time_passed" {
                notice = PickTimeLogic.passedLine
            } else {
                session.handle(error)
                toasts.error(error)
            }
        }
    }
}
