import SwiftUI
import VamoKit

struct EditSessionForm: View {
    let session: SessionView
    let roster: [RosterEntry]
    let reload: @MainActor () async -> Void
    @Environment(SessionStore.self) private var store
    @Environment(Toasts.self) private var toasts
    @Environment(\.dismiss) private var dismiss
    @State private var courts: [Court] = []
    @State private var tiers: [TierOptions.Option] = []
    @State private var date = Date()
    @State private var starts = Date()
    @State private var lengthMin = 60
    @State private var courtId = ""
    @State private var place = ""
    @State private var price = ""
    @State private var levelSystem = ""
    @State private var levelMin = ""
    @State private var levelMax = ""
    @State private var levelTiers: Set<String> = []
    @State private var ageLo = AgeRange.min
    @State private var ageHi = AgeRange.max
    @State private var maxPlayers = ""
    @State private var note = ""
    @State private var courtStatus = "unknown"
    @State private var confirmation = ""
    @State private var ifDeclined = "keep"
    @State private var saving = false
    @State private var filled = false
    @State private var tooLow: LimitTooLowInfo?
    @State private var moveSheet = false

    private var s: SessionView { session }
    private var tz: TimeZone { TimeZone(identifier: s.timezone) ?? .current }
    private var isClass: Bool { s.kind == "group" || s.kind == "semi_private" }
    private var liveNames: [String] {
        roster.filter { !["cancelled", "late_cancelled", "declined"].contains($0.status) }.map(\.playerName)
    }
    private var singleFirst: String? {
        let live = roster.filter { !["cancelled", "late_cancelled", "declined"].contains($0.status) }
        guard live.count == 1, let one = live.first else { return nil }
        return EventPlayerStatus.firstName(one.playerName)
    }

    private var subtitle: String {
        if isClass { return "\(s.title) · \(formDayLabel)" }
        let kind = s.kind == "hitting" ? "Paid hitting" : "Private lesson"
        let who = singleFirst.map { "\($0), " } ?? ""
        let full = roster.filter { !["cancelled", "late_cancelled", "declined"].contains($0.status) }.first?.playerName
        return "\(kind) · \(full ?? who) · \(formDayLabel)"
    }

    private var typeLine: String {
        switch s.kind {
        case "private": return "Type: Private."
        case "hitting": return "Type: Paid hitting."
        default: return "Type: Group."
        }
    }

    private var formDayLabel: String {
        CalendarAgenda.label(Zoned.strings(date, timeZone: s.timezone).date)
    }

    private var moveLine: String {
        if isClass { return "For a new time or place, Save asks for the reason. Then move the class now, or ask everyone first." }
        return "A new time or place needs \(singleFirst.map { "\($0)’s" } ?? "the player’s") yes first."
    }

    private var sessionDuration: Int { Int(s.endsAt.timeIntervalSince(s.startsAt) / 60) }
    private var sessionDate: String { Zoned.strings(s.startsAt, timeZone: s.timezone).date }
    private var sessionStart: String { Zoned.strings(s.startsAt, timeZone: s.timezone).time }

    private var formDate: String { Zoned.strings(date, timeZone: s.timezone).date }
    private var formStart: String { Zoned.strings(starts, timeZone: s.timezone).time }

    private var timePlaceChanged: Bool {
        formDate != sessionDate || formStart != sessionStart || lengthMin != sessionDuration
            || !courtId.isEmpty || place != (s.locationName ?? "")
    }

    private var priceCents: Int? {
        guard isClass, let cents = MoneyParse.cents(price), cents >= 0, cents != s.priceCents else { return nil }
        return cents
    }

    private var levelChanged: Bool {
        levelSystem != (s.levelSystem ?? "")
            || levelDouble(levelMin) != s.levelMin || levelDouble(levelMax) != s.levelMax
            || levelTiers != Set(s.levelTiers ?? [])
    }

    private var agesChanged: Bool {
        ageLo != (s.ageMin ?? AgeRange.min) || ageHi != (s.ageMax ?? AgeRange.max)
    }

    private var capacityValue: Int { max(1, Int(maxPlayers) ?? s.capacity) }

    var body: some View {
        VStack(spacing: 0) {
            HStack(spacing: 11) {
                Button { dismiss() } label: {
                    Image(systemName: "chevron.left")
                        .font(.system(size: 17, weight: .semibold))
                        .foregroundStyle(EP.text(.primary, on: .green))
                        .frame(width: 42, height: 42)
                        .background(Circle().fill(Color.white))
                        .accessibilityHidden(true)
                }
                .buttonStyle(.plain)
                .contentShape(Circle())
                .accessibilityLabel("Back")
                .accessibilityIdentifier("editSession.back")
                VStack(alignment: .leading, spacing: 2) {
                    Text("Edit")
                        .font(.system(size: 22, weight: .bold))
                        .foregroundStyle(EP.text(.primary, on: .green))
                        .accessibilityIdentifier("editSession.title")
                    Text(subtitle)
                        .font(.system(size: 13))
                        .foregroundStyle(EP.text(.secondary, on: .green))
                        .accessibilityIdentifier("editSession.subtitle")
                }
                .frame(maxWidth: .infinity, alignment: .leading)
            }
            .padding(.horizontal, 16)
            .padding(.bottom, 8)
            ScrollView {
                VStack(alignment: .leading, spacing: 12) {
                    Text(typeLine).font(.subheadline).accessibilityIdentifier("editSession.type")
                    VStack(alignment: .leading, spacing: 4) {
                        Text("For").font(.subheadline.weight(.medium))
                        Text(liveNames.joined(separator: ", "))
                            .font(.subheadline)
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .padding(10)
                            .overlay(RoundedRectangle(cornerRadius: 10, style: .continuous).strokeBorder(EP.hairline))
                            .accessibilityIdentifier("editSession.for")
                    }
                    VStack(spacing: 0) {
                        FormDateTimeRow(label: "Date", selection: $date, timeZone: tz)
                        Divider().overlay(EP.hairline)
                        FormDateTimeRow(label: "Starts", selection: $starts, components: [.hourAndMinute], timeZone: tz)
                        Divider().overlay(EP.hairline)
                        HStack {
                            Text("Length").font(.subheadline)
                            Spacer()
                            Stepper("\(lengthMin) min", value: $lengthMin, in: 15...480, step: 15)
                                .accessibilityIdentifier("editSession.length")
                        }
                    }
                    .environment(\.timeZone, tz)
                    .environment(\.calendar, Zoned.calendar(s.timezone))
                    Text("Changes apply to \(formDayLabel) only.")
                        .font(.subheadline).foregroundStyle(SagePaint.secondaryText)
                        .accessibilityIdentifier("editSession.scope")
                    if isClass {
                        FormField("Price per player ($)", text: $price, prompt: "40", keyboard: .decimalPad, boxed: true)
                        Text("For new bookings on this date. Players already booked keep their price.")
                            .font(.caption).foregroundStyle(SagePaint.secondaryText)
                        Picker("Level guide", selection: $levelSystem) {
                            Text("All levels").tag("")
                            Text("NTRP").tag("ntrp")
                            Text("UTR").tag("utr")
                            Text("WTN").tag("wtn")
                        }
                        .accessibilityIdentifier("editSession.levelSystem")
                        if !levelSystem.isEmpty {
                            HStack(spacing: 16) {
                                FormField("From", text: $levelMin, keyboard: .decimalPad)
                                FormField("To", text: $levelMax, keyboard: .decimalPad)
                            }
                        }
                        if !tiers.isEmpty {
                            DisclosureGroup("Levels for players without a rating (optional)") {
                                ForEach(tiers.filter { s.audience != "adults" || !$0.juniorsOnly }) { tier in
                                    Toggle(tier.label, isOn: Binding { levelTiers.contains(tier.value) } set: { on in
                                        if on { levelTiers.insert(tier.value) } else { levelTiers.remove(tier.value) }
                                    })
                                    .toggleStyle(VamoToggleStyle())
                                }
                            }
                        }
                        SageHeader("AGES")
                        AgeRangeSlider(lo: $ageLo, hi: $ageHi, identifier: "editSession.ages")
                        FormField("Max players", text: $maxPlayers, prompt: "8", keyboard: .numberPad, boxed: true)
                        if let tooLow {
                            Text(ClassWaitlistLogic.tooLowLine(booked: tooLow.booked, held: tooLow.held, lowest: tooLow.lowestThatWorks))
                                .font(.subheadline).foregroundStyle(EP.readable)
                                .padding(10)
                                .frame(maxWidth: .infinity, alignment: .leading)
                                .background(Color(hex: 0xFFF6DF), in: RoundedRectangle(cornerRadius: 10, style: .continuous))
                                .accessibilityIdentifier("editSession.tooLow")
                        }
                    } else {
                        Text("Price \(VamoFormat.money(s.priceCents)). \(singleFirst.map { "\($0) booked" } ?? "Booked") at this price, so it stays.")
                            .font(.subheadline)
                            .accessibilityIdentifier("editSession.priceStays")
                    }
                    CourtPicker(courtId: $courtId, place: $place, courts: courts.map(CourtOption.init), scope: "editSession.court", labelCaps: false)
                    FormField("Note for players", text: $note, prompt: "Bring water; we’re on court 4 today", boxed: true)
                    Picker("Court booking", selection: $courtStatus) {
                        Text("Not set").tag("unknown")
                        Text("Needs booking").tag("needs_booking")
                        Text("Booked").tag("booked")
                        Text("First-come courts").tag("walk_up")
                    }
                    if courtStatus == "booked" { FormField("Confirmation #", text: $confirmation, boxed: true) }
                    if let url = s.courtBookingUrl.flatMap(URL.init(string:)), courtStatus != "booked" {
                        Link(destination: url) { Label("Book the court", systemImage: "arrow.up.right.square") }
                    }
                    Text(moveLine)
                        .font(.subheadline).foregroundStyle(SagePaint.secondaryText)
                        .accessibilityIdentifier("editSession.moveLine")
                    if singleFirst != nil {
                        SageHeader("IF \(singleFirst!.uppercased()) DECLINES")
                        ForEach([("keep", "Keep the lesson as it is"), ("cancel", "Cancel the lesson, at no charge")], id: \.0) { value, label in
                            Button {
                                ifDeclined = value
                            } label: {
                                HStack(spacing: 10) {
                                    Image(systemName: ifDeclined == value ? "checkmark.circle.fill" : "circle")
                                        .foregroundStyle(ifDeclined == value ? Color(hex: 0x4F7463) : SagePaint.secondaryText)
                                        .accessibilityHidden(true)
                                    Text(label).font(.subheadline).foregroundStyle(Color.primary)
                                    Spacer()
                                }
                                .padding(10)
                                .overlay(RoundedRectangle(cornerRadius: 10, style: .continuous).strokeBorder(EP.hairline))
                            }
                            .buttonStyle(.plain)
                            .accessibilityIdentifier("editSession.ifDeclined.\(value)")
                        }
                    }
                    Button(saving ? "Saving…" : "Save") { Task { await save() } }
                        .buttonStyle(EPProminent())
                        .disabled(saving)
                        .accessibilityIdentifier("editSession.save")
                }
                .padding(.horizontal, 16)
                .padding(.vertical, 12)
            }
        }
        .background(EP.hero.ignoresSafeArea())
        .environment(\.colorScheme, .light)
        .onAppear(perform: fill)
        .task {
            courts = (try? await store.api.allPages(.listCourts, NoInput())) ?? []
            tiers = (try? await store.api.run(.listLevels, TierOptionsInput(junior: true)).tiers) ?? []
        }
        .sheet(isPresented: $moveSheet) {
            CoachMoveSheet(sessionId: s.id, sessionKind: s.kind, sessionTitle: s.title, timeZone: s.timezone,
                           startsAt: s.startsAt, endsAt: s.endsAt, place: s.locationName, repeats: s.oneTime != true,
                           initialDay: formDate, initialStartTime: formStart, initialDurationMinutes: lengthMin,
                           initialCourtId: courtId.isEmpty ? nil : courtId, initialPlace: place,
                           initialIfDeclined: singleFirst != nil ? ifDeclined : nil,
                           reload: reload,
                           onDone: { toast in
                               moveSheet = false
                               toasts.success(toast)
                               Task { @MainActor in await reload(); dismiss() }
                           },
                           onBack: { moveSheet = false })
        }
        .toastLayer(toasts)
    }

    private func levelDouble(_ text: String) -> Double? {
        let trimmed = text.trimmingCharacters(in: .whitespaces)
        guard !trimmed.isEmpty else { return nil }
        return Double(trimmed)
    }

    private func levelString(_ value: Double?) -> String {
        guard let value else { return "" }
        return value == value.rounded() ? String(Int(value)) : String(value)
    }

    private func fill() {
        guard !filled else { return }
        filled = true
        date = s.startsAt
        starts = s.startsAt
        lengthMin = sessionDuration
        place = s.locationName ?? ""
        price = s.priceCents > 0 ? MoneyParse.dollars(s.priceCents) : ""
        levelSystem = s.levelSystem ?? ""
        levelMin = levelString(s.levelMin)
        levelMax = levelString(s.levelMax)
        levelTiers = Set(s.levelTiers ?? [])
        ageLo = s.ageMin ?? AgeRange.min
        ageHi = s.ageMax ?? AgeRange.max
        maxPlayers = String(s.capacity)
        note = s.note ?? ""
        courtStatus = s.courtStatus ?? "unknown"
        confirmation = s.courtConfirmation ?? ""
    }

    private func buildInput(version: String?, oldTime: Bool) -> UpdateSessionInput {
        let local = oldTime ? (date: sessionDate, time: sessionStart) : (date: formDate, time: formStart)
        var input = UpdateSessionInput(sessionId: s.id, date: local.date, startTime: local.time,
                                       durationMinutes: oldTime ? sessionDuration : lengthMin,
                                       capacity: capacityValue, note: note.isEmpty ? nil : note,
                                       courtStatus: courtStatus, courtConfirmation: confirmation.isEmpty ? nil : confirmation)
        input.version = version
        input.priceCents = priceCents
        if isClass, levelChanged {
            input.levelSystem = levelSystem
            input.levelMin = levelDouble(levelMin)
            input.levelMax = levelDouble(levelMax)
            input.levelTiers = Array(levelTiers)
        }
        if isClass, agesChanged {
            input.ageMin = ageLo
            input.ageMax = ageHi
        }
        return input
    }

    private var anythingChanged: Bool {
        timePlaceChanged || priceCents != nil || (isClass && levelChanged) || (isClass && agesChanged)
            || capacityValue != s.capacity || note != (s.note ?? "") || courtStatus != (s.courtStatus ?? "unknown")
            || confirmation != (s.courtConfirmation ?? "")
    }

    private func freshVersion() async -> String? {
        let rows: [RosterEntry] = (try? await store.api.allPages(.getRoster, SessionIdInput(sessionId: s.id))) ?? []
        return rows.compactMap(\.version).first ?? roster.compactMap(\.version).first
    }

    private func save() async {
        guard !saving else { return }
        guard anythingChanged else { dismiss(); return }
        saving = true
        defer { saving = false }
        tooLow = nil
        let version = await freshVersion()
        if timePlaceChanged {
            let input = buildInput(version: version, oldTime: true)
            do throws(APIError) {
                let result: Notified = try await store.api.run(.updateSession, input)
                store.dataChanged()
                if let message = result.message { toasts.success(message) }
            } catch {
                if let info = error.limitTooLowConflict() {
                    tooLow = info
                } else {
                    store.handle(error)
                    toasts.error(error)
                }
                return
            }
            await reload()
            moveSheet = true
            return
        }
        do throws(APIError) {
            let input = buildInput(version: version, oldTime: false)
            let result: Notified = try await store.api.run(.updateSession, input)
            store.dataChanged()
            if let message = result.message {
                toasts.success(message)
            } else if let notified = result.notified, notified > 0 {
                toasts.success(timePlaceChanged ? "\(notified) player\(notified == 1 ? "" : "s") notified of the new time." : "\(notified) player\(notified == 1 ? "" : "s") notified.")
            }
            await reload()
            dismiss()
        } catch {
            if let info = error.limitTooLowConflict() {
                tooLow = info
            } else {
                store.handle(error)
                toasts.error(error)
            }
        }
    }
}
