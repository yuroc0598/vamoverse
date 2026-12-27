import SwiftUI
import VamoKit

struct SingleLessonScreen: View {
    var initialDate: String? = nil
    var initialTime: String? = nil
    var initialPlayerId: String? = nil
    var initialKind: String? = nil
    var lessonRequestId: String? = nil
    @Environment(SessionStore.self) private var session
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        EPPageScreen(title: nil, header: {
            EPPageHeader(title: "New lesson", back: { dismiss() }, bandHeight: 60, backSize: 41, backLeading: 11, titleSize: 20, titleWeight: .semibold, gap: 12)
        }) {
            Loaded(load: { () async throws(APIError) in
                (try await session.api.run(.getCoachSettings, NoInput()), try await session.api.allPages(.listClients, ClientsListInput()) as [Client], try await session.api.allPages(.listCourts, NoInput()) as [Court], await asked())
            }, reloadsOnDataChange: false) { data, _ in
                SingleLessonForm(settings: data.0, clients: data.1, courts: data.2, initialDate: initialDate, initialTime: initialTime, initialPlayerId: initialPlayerId, initialKind: initialKind, lessonRequestId: lessonRequestId, asked: data.3)
            }
        }
        .toolbar(.hidden, for: .navigationBar)
    }

    private func asked() async -> PickedPlayer? {
        guard let lessonRequestId, !lessonRequestId.isEmpty else { return nil }
        let card: LessonCard? = try? await session.api.run(.getCoachLessonRequest, JoinRequestInput(requestId: lessonRequestId))
        return card.map(PickedPlayer.init(request:))
    }
}

private struct SingleLessonForm: View {
    let settings: ProviderSettings
    let clients: [Client]
    let courts: [Court]
    var initialDate: String? = nil
    var initialTime: String? = nil
    var initialPlayerId: String? = nil
    var initialKind: String? = nil
    var lessonRequestId: String? = nil
    var asked: PickedPlayer? = nil
    @Environment(SessionStore.self) private var session
    @Environment(Toasts.self) private var toasts
    @Environment(Navigator.self) private var navigator
    @Environment(\.dismiss) private var dismiss
    @State private var kind = "private"
    @State private var playerId = ""
    @State private var person: PickedPlayer? = nil
    @State private var invitePhone = ""
    @State private var inviteName = ""
    @State private var inviteNameMissing = false
    @State private var groupPlayers: [PickedPlayer] = []
    @State private var day = Business.now()
    @State private var starts = Business.now()
    @State private var length = 60
    @State private var repeatWeekly = false
    @State private var price = ""
    @State private var courtId = ""
    @State private var levelSystem = ""
    @State private var ageLo = AgeRange.min
    @State private var ageHi = AgeRange.max
    @State private var players = ""
    @State private var locationName = ""
    @State private var saving = false
    @State private var pastStart = false
    @State private var publishError: String? = nil
    @State private var appliedInitial = false
    @State private var holidays: String? = nil
    @State private var holidaysSkip: String? = nil
    @State private var holidaysKeep: String? = nil
    @State private var holidayRequest: OfferingInput? = nil
    @State private var clash: String? = nil
    @State private var clashSkip: String? = nil
    @State private var clashCancel: String? = nil
    @State private var clashRequest: OfferingInput? = nil

    private var timezone: String { settings.timezone }
    private var payHow: PayHow { settings.payHow }
    private var isGroup: Bool { kind == "group" }
    private func refillPrice() {
        guard price.isEmpty, let cents = settings.rate(for: kind) else { return }
        price = cents % 100 == 0 ? String(cents / 100) : String(format: "%.2f", Double(cents) / 100)
    }
    private func resendClash() {
        guard var request = clashRequest else { return }
        clashRequest = nil
        request.skipEventDays = true
        publish(request)
    }
    private var picked: PickedPlayer? { PlayerPickerModel.chosen(playerId: playerId, students: clients, picked: person) }

    private func toggleGroup(_ pick: PickedPlayer) {
        if let index = groupPlayers.firstIndex(where: { $0.key == pick.key }) {
            groupPlayers.remove(at: index)
        } else {
            groupPlayers.append(pick)
        }
    }

    private func cents(_ text: String) -> Int? { MoneyParse.cents(text) }

    private func clearErrors() {
        publishError = nil
        pastStart = false
        inviteNameMissing = false
    }

    private func submit() {
        guard !saving else { return }
        publishError = nil
        let dayString = Zoned.strings(day, timeZone: timezone).date
        let timeString = Zoned.strings(starts, timeZone: timezone).time
        guard let start = Zoned.date(dayString, timeString, timeZone: timezone), start > Business.now() else { pastStart = true; return }
        pastStart = false
        let weekday = Zoned.calendar(timezone).component(.weekday, from: start) - 1
        var input = OfferingInput(
            kind: kind, title: isGroup ? "Group lesson" : (kind == "hitting" ? "Hitting" : "Private lesson"),
            description: nil, discipline: nil, audience: AgeRange.audience(lo: ageLo, hi: ageHi, fallback: "adults"),
            capacity: isGroup ? (Int(players) ?? 4) : 1,
            priceCents: cents(price) ?? 0, methods: (cents(price) ?? 0) > 0 ? payHow.methodChoices.filter(\.allowed).map(\.value) : [], cardTiming: nil,
            acceptsCredits: false,
            levelSystem: levelSystem.isEmpty ? nil : levelSystem,
            levelMin: nil, levelMax: nil,
            visibility: "public", courtId: courtId.isEmpty ? nil : courtId,
            locationName: courtId.isEmpty && !locationName.isEmpty ? locationName : nil, locationNote: nil,
            startDate: dayString, startTime: timeString, durationMinutes: length,
            slotsPerDay: 1,
            repeatWeekdays: repeatWeekly ? [weekday] : nil,
            repeatEveryWeeks: 1, endDate: nil,
            ageMin: ageLo, ageMax: ageHi)
        input.forPlayerId = !isGroup && !playerId.isEmpty ? playerId : nil
        input.lessonRequestId = !isGroup ? lessonRequestId : nil
        if !isGroup, !invitePhone.isEmpty {
            guard !inviteName.trimmingCharacters(in: .whitespaces).isEmpty else { inviteNameMissing = true; return }
            inviteNameMissing = false
            input.forPhone = invitePhone
            input.forName = inviteName.trimmingCharacters(in: .whitespaces)
        }
        publish(input)
    }

    private func publish(_ input: OfferingInput) {
        saving = true
        Task {
            defer { saving = false }
            do throws(APIError) {
                let result: OfferingSaved = try await session.api.run(.createOffering, input)
                if isGroup, let sessionId = result.sessionId {
                    var failed: [String] = []
                    for pick in groupPlayers {
                        guard let pid = pick.playerId else { continue }
                        do throws(APIError) {
                            _ = try await session.api.run(.addPlayerToSession, AddPlayerInput(sessionId: sessionId, playerId: pid, allFuture: false))
                        } catch {
                            failed.append(pick.name)
                        }
                    }
                    let phoneChips = groupPlayers.filter(\.isPhoneInvite)
                    if !phoneChips.isEmpty {
                        do throws(APIError) {
                            let sent = try await session.api.run(.textInvites, TextInvitesInput(people: phoneChips.map {
                                TextInvitesInput.Person(name: nil, phone: $0.key.replacingOccurrences(of: "phone:", with: ""))
                            }))
                            toasts.success(sent.message)
                        } catch {
                            failed.append(contentsOf: phoneChips.map(\.name))
                        }
                    }
                    if !failed.isEmpty {
                        let message = "Couldn't add \(failed.joined(separator: ", ")) to the session."
                        publishError = message
                        toasts.error(APIError(code: "add_player", message: message, status: 0))
                    }
                }
                session.dataChanged()
                if let sessionId = result.sessionId {
                    navigator.open(.session(id: sessionId), isProvider: session.account?.isProvider ?? false)
                } else {
                    dismiss()
                }
            } catch {
                if error.reason == "holidays" {
                    holidayRequest = input
                    holidaysSkip = error.choice("skip")
                    holidaysKeep = error.choice("keep")
                    holidays = error.message
                    return
                }
                if error.reason == "overlap_event" {
                    clashRequest = input
                    clashSkip = error.choice("skip")
                    clashCancel = error.choice("cancel")
                    clash = error.message
                    return
                }
                session.handle(error)
                publishError = error.plainMessage
                toasts.error(error)
            }
        }
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
            Text("Type").font(.caption).foregroundStyle(SagePaint.secondaryText).textCase(.uppercase)
            EPSegmented(selection: $kind, options: initialKind == "hitting" || kind == "hitting" ? [("private", "Private"), ("group", "Group"), ("hitting", "Hitting")] : [("private", "Private"), ("group", "Group")], label: "Type", identifier: "lessonForm.kind", buttonHeight: 44)
            if !isGroup {
                Group {
                    PlayerPickerField(title: "For", placeholder: "Search a player",
                        text: picked?.name ?? (invitePhone.isEmpty ? "" : "Text an invite to " + PickedPlayer.formatInvitePhone(invitePhone)),
                        students: clients.map(PickedPlayer.init(student:)), identifier: "lessonForm.for",
                        onPick: { pick in
                            playerId = pick.playerId ?? ""
                            person = pick
                            invitePhone = ""
                            inviteName = ""
                            inviteNameMissing = false
                        }, onInvitePhone: { digits in
                            playerId = ""
                            invitePhone = digits
                            inviteNameMissing = false
                        })
                }
            }
            if isGroup {
                Group {
                    PlayerPickerField(title: "For", placeholder: "Search players",
                        chips: groupPlayers, onRemoveChip: toggleGroup,
                        students: clients.map(PickedPlayer.init(student:)),
                        multi: true, selected: Set(groupPlayers.map(\.key)), identifier: "lessonForm.forGroup",
                        onPick: toggleGroup, onToggle: toggleGroup,
                        onInvitePhone: { digits in
                            let chip = PickedPlayer.invite(digits: digits)
                            if !groupPlayers.contains(where: { $0.key == chip.key }) {
                                groupPlayers.append(chip)
                            }
                            invitePhone = ""
                            inviteName = ""
                            inviteNameMissing = false
                        },
                        onAdd: {})
                }
            }
            if !isGroup, !invitePhone.isEmpty {
                FormField("Name for text", text: $inviteName, prompt: "Their name", identifier: "lessonForm.forName", boxed: true, labelWeight: .regular)
                if inviteNameMissing {
                    Text("Add their name for the text.").font(.caption).foregroundStyle(Color.red)
                        .accessibilityIdentifier("lessonForm.forNameMissing")
                }
            }
            VStack(spacing: 0) {
                FormBoxedDate(label: "Date", selection: $day, identifier: "lessonForm.day", labelWeight: .regular, compact: true, inCard: true, smallCalendar: true, timeZone: TimeZone(identifier: timezone) ?? .current)
                Rectangle().fill(EP.hairline).frame(height: EmeraldPearl.Geometry.hairline)
                    .accessibilityHidden(true)
                FormBoxedDate(label: "Starts", selection: $starts, components: .hourAndMinute, identifier: "lessonForm.starts", labelWeight: .regular, compact: true, inCard: true, customWheel: true, timeZone: TimeZone(identifier: timezone) ?? .current)
                Rectangle().fill(EP.hairline).frame(height: EmeraldPearl.Geometry.hairline)
                    .accessibilityHidden(true)
                FormLengthRow(selection: $length, identifier: "lessonForm.length", labelWeight: .regular, inCard: true)
            }
            .background(EP.white, in: RoundedRectangle(cornerRadius: EmeraldPearl.Geometry.cardRadius, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: EmeraldPearl.Geometry.cardRadius, style: .continuous).strokeBorder(EP.hairline, lineWidth: EmeraldPearl.Geometry.hairline))
            if pastStart {
                Text("Pick a time in the future.").font(.caption).foregroundStyle(Color.red)
                    .accessibilityIdentifier("lessonForm.pastStart")
            }
            Group {
                Toggle("Repeat weekly", isOn: $repeatWeekly)
                    .toggleStyle(EPToggleStyle())
                    .accessibilityIdentifier("lessonForm.repeat")
                FormField(isGroup ? "Price per player" : "Price", text: $price, keyboard: .decimalPad, identifier: "lessonForm.price", boxed: true, labelWeight: .regular)
                if let preview = MoneyParse.cents(price) {
                    Text(MoneyParse.savedLine(preview)).font(.footnote).foregroundStyle(SagePaint.secondaryText)
                        .accessibilityIdentifier("lessonForm.price.savedAs")
                }
                LessonPickerRow(label: "Level", selection: $levelSystem, identifier: "lessonForm.level", labelWeight: .regular, display: { $0.isEmpty ? "Any level" : $0.uppercased() }) {
                    Text("Any level").tag("")
                    Text("UTR").tag("utr")
                    Text("NTRP").tag("ntrp")
                    Text("WTN").tag("wtn")
                }
            }
            Text("Ages").font(.caption).foregroundStyle(SagePaint.secondaryText).textCase(.uppercase)
            AgeRangeSlider(lo: $ageLo, hi: $ageHi)
            if isGroup {
                Group {
                    FormField("Players", text: $players, keyboard: .numberPad, identifier: "lessonForm.players", boxed: true, labelWeight: .regular)
                }
            }
            Group {
                CourtPicker(courtId: $courtId, place: $locationName, courts: courts.map(CourtOption.init), scope: "lessonForm.where", labelCaps: false)
            }
            Group {
                Button { submit() } label: { Text(saving ? "Publishing…" : "Publish").frame(maxWidth: .infinity) }
                    .buttonStyle(EPProminent())
                    .controlSize(.large)
                    .disabled(saving)
                    .accessibilityIdentifier("lessonForm.submit")
                if let publishError {
                    Text(publishError).font(.caption).foregroundStyle(Color.red)
                        .accessibilityIdentifier("lessonForm.publishError")
                }
            }
            }
            .padding(.horizontal, 17)
        }
        .background(EP.white)
        .alert(holidays ?? "", isPresented: Binding { holidays != nil } set: { if !$0 { holidays = nil } }) {
            Button(holidaysSkip ?? "Skip them") { resendHolidays("skip") }
            Button(holidaysKeep ?? "Keep them") { resendHolidays("keep") }
            Button("Cancel", role: .cancel) {}
        }
        .alert(clash ?? "", isPresented: Binding { clash != nil } set: { if !$0 { clash = nil } }) {
            if let skip = clashSkip {
                Button(skip) { resendClash() }
            }
            Button(clashCancel ?? "Pick another time", role: .cancel) {}
        }
        .onAppear { applyInitial(); refillPrice() }
        .onChange(of: day) { clearErrors() }
        .onChange(of: starts) { clearErrors() }
        .onChange(of: length) { clearErrors() }
        .onChange(of: repeatWeekly) { clearErrors() }
        .onChange(of: playerId) { clearErrors() }
        .onChange(of: invitePhone) { clearErrors() }
        .onChange(of: groupPlayers) { clearErrors() }
        .onChange(of: kind) { clearErrors(); refillPrice() }
        .onChange(of: price) { clearErrors() }
        .onChange(of: inviteName) { clearErrors() }
        .onChange(of: players) { clearErrors() }
        .onChange(of: courtId) { clearErrors() }
        .onChange(of: locationName) { clearErrors() }
        .onChange(of: levelSystem) { clearErrors() }
        .onChange(of: ageLo) { clearErrors() }
        .onChange(of: ageHi) { clearErrors() }
    }

    private func resendHolidays(_ choice: String) {
        guard var request = holidayRequest else { return }
        request.holidays = choice
        publish(request)
    }

    private func applyInitial() {
        guard !appliedInitial else { return }
        appliedInitial = true
        if let pid = initialPlayerId, !pid.isEmpty { playerId = pid; person = asked }
        if let ik = initialKind, ["private", "group", "hitting"].contains(ik) { kind = ik }
        refillPrice()
        if let initialDate, let initialTime, let at = Zoned.date(initialDate, initialTime, timeZone: timezone) {
            day = at
            starts = at
        } else if let initialDate, let at = Zoned.date(initialDate, "12:00", timeZone: timezone) {
            day = at
        } else if initialDate == nil, let today = navigator.coachNav?.today, let at = Zoned.date(today, "12:00", timeZone: timezone) {
            day = at
        }
    }
}
