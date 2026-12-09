import SwiftUI
import VamoKit

struct SingleLessonScreen: View {
    var initialDate: String? = nil
    var initialTime: String? = nil
    @Environment(SessionStore.self) private var session

    var body: some View {
        Loaded(load: { () async throws(APIError) in
            (try await session.api.run(.providerSettings), try await session.api.run(.clientsList, ClientsListInput()))
        }, reloadsOnDataChange: false) { data, _ in
            SingleLessonForm(timezone: data.0.timezone, clients: data.1, initialDate: initialDate, initialTime: initialTime)
        }
        .navigationTitle("New lesson")
        .navigationBarTitleDisplayMode(.inline)
    }
}

private struct SingleLessonForm: View {
    let timezone: String
    let clients: [Client]
    var initialDate: String? = nil
    var initialTime: String? = nil
    @Environment(SessionStore.self) private var session
    @Environment(Toasts.self) private var toasts
    @Environment(Navigator.self) private var navigator
    @Environment(\.dismiss) private var dismiss
    @State private var kind = "private"
    @State private var playerSearch = ""
    @State private var playerId = ""
    @State private var day = Date()
    @State private var starts = Date()
    @State private var length = 60
    @State private var repeatWeekly = true
    @State private var price = ""
    @State private var levelSystem = ""
    @State private var levelMin = ""
    @State private var levelMax = ""
    @State private var audience = "adults"
    @State private var players = ""
    @State private var locationName = ""
    @State private var saving = false
    @State private var pastStart = false
    @State private var appliedInitial = false

    private var isGroup: Bool { kind == "group" }
    private var matches: [Client] {
        let q = playerSearch.trimmingCharacters(in: .whitespaces).lowercased()
        guard !q.isEmpty else { return [] }
        return clients.filter { $0.playerId != playerId && ($0.playerName.lowercased().contains(q) || $0.contactName.lowercased().contains(q)) }
    }
    private var picked: Client? { clients.first { $0.playerId == playerId } }

    private func cents(_ text: String) -> Int? {
        let cleaned = text.replacingOccurrences(of: "$", with: "").replacingOccurrences(of: ",", with: "").trimmingCharacters(in: .whitespaces)
        return Double(cleaned).map { Int(($0 * 100).rounded()) }
    }

    private func submit() {
        guard !saving else { return }
        let dayString = Zoned.strings(day, timeZone: timezone).date
        let timeString = Zoned.strings(starts, timeZone: timezone).time
        guard let start = Zoned.date(dayString, timeString, timeZone: timezone), start > Business.now() else { pastStart = true; return }
        pastStart = false
        let weekday = Zoned.calendar(timezone).component(.weekday, from: start) - 1
        var input = OfferingInput(
            kind: kind, title: isGroup ? "Group lesson" : "Private lesson",
            description: nil, discipline: nil, audience: audience,
            capacity: isGroup ? (Int(players) ?? 4) : 1,
            priceCents: cents(price) ?? 0, methods: [], cardTiming: nil,
            acceptsCredits: false,
            levelSystem: levelSystem.isEmpty ? nil : levelSystem,
            levelMin: levelSystem.isEmpty ? nil : Double(levelMin), levelMax: levelSystem.isEmpty ? nil : Double(levelMax),
            visibility: "public", courtId: nil,
            locationName: locationName.isEmpty ? nil : locationName, locationNote: nil,
            startDate: dayString, startTime: timeString, durationMinutes: length,
            slotsPerDay: 1,
            repeatWeekdays: repeatWeekly ? [weekday] : nil,
            repeatEveryWeeks: 1, endDate: nil)
        input.playerId = !isGroup && !playerId.isEmpty ? playerId : nil
        saving = true
        Task {
            defer { saving = false }
            do throws(APIError) {
                let result: OfferingSaved = try await session.api.run(.offeringsCreate, input)
                if let sessionId = result.sessionId {
                    navigator.open(.session(id: sessionId), isProvider: session.account?.isProvider ?? false)
                } else {
                    dismiss()
                }
            } catch {
                session.handle(error)
                toasts.error(error)
            }
        }
    }

    var body: some View {
        Form {
            Text("Type").font(.caption).foregroundStyle(SagePaint.secondaryText).textCase(.uppercase)
            Picker("Type", selection: $kind) {
                Text("Private").tag("private")
                Text("Group").tag("group")
            }
            .pickerStyle(.segmented)
            .accessibilityIdentifier("lessonForm.kind")
            if !isGroup {
                Section {
                    FormField("For", text: $playerSearch, prompt: "Search a player", identifier: "lessonForm.for", boxed: true)
                    if let picked {
                        Button { playerId = ""; playerSearch = "" } label: {
                            HStack {
                                Text(picked.playerName).foregroundStyle(.primary)
                                Spacer()
                                Image(systemName: "xmark.circle.fill").foregroundStyle(Color.secondary)
                            }
                        }
                        .buttonStyle(.plain)
                        .accessibilityIdentifier("lessonForm.forPicked")
                    }
                    ForEach(matches.prefix(5)) { client in
                        Button { playerId = client.playerId; playerSearch = client.playerName } label: {
                            HStack {
                                Text(client.playerName).foregroundStyle(.primary)
                                Spacer()
                                Text(client.contactName).font(.caption).foregroundStyle(SagePaint.secondaryText)
                            }
                        }
                        .buttonStyle(.plain)
                        .accessibilityIdentifier("lessonForm.for.\(client.playerName)")
                    }
                }
            }
            Section {
                FormBoxedDate(label: "Day", selection: $day, identifier: "lessonForm.day")
                FormBoxedDate(label: "Starts", selection: $starts, components: .hourAndMinute, identifier: "lessonForm.starts")
                if pastStart {
                    Text("Pick a time in the future.").font(.caption).foregroundStyle(Color.red)
                        .accessibilityIdentifier("lessonForm.pastStart")
                }
            }
            Text("Length").font(.caption).foregroundStyle(SagePaint.secondaryText).textCase(.uppercase)
            Picker("Length", selection: $length) {
                Text("60 min").tag(60)
                Text("90 min").tag(90)
                Text("120 min").tag(120)
            }
            .pickerStyle(.segmented)
            .accessibilityIdentifier("lessonForm.length")
            Section {
                Toggle("Repeat weekly", isOn: $repeatWeekly)
                    .accessibilityIdentifier("lessonForm.repeat")
                FormField(isGroup ? "Price per player" : "Price", text: $price, keyboard: .decimalPad, identifier: "lessonForm.price", boxed: true)
                FormBoxedPicker(label: "Level", selection: $levelSystem, identifier: "lessonForm.level") {
                    Text("Any level").tag("")
                    Text("UTR").tag("utr")
                    Text("NTRP").tag("ntrp")
                    Text("WTN").tag("wtn")
                }
                if !levelSystem.isEmpty {
                    HStack(spacing: 16) {
                        FormField("From", text: $levelMin, keyboard: .decimalPad, boxed: true)
                        FormField("To", text: $levelMax, keyboard: .decimalPad, boxed: true)
                    }
                }
            }
            Text("Ages").font(.caption).foregroundStyle(SagePaint.secondaryText).textCase(.uppercase)
            Picker("Ages", selection: $audience) {
                Text("Adults").tag("adults")
                Text("Kids only").tag("juniors")
            }
            .pickerStyle(.segmented)
            .accessibilityIdentifier("lessonForm.ages")
            if isGroup {
                Section {
                    FormField("Players", text: $players, keyboard: .numberPad, identifier: "lessonForm.players", boxed: true)
                }
            }
            Section {
                FormField("Where", text: $locationName, prompt: "Court or address", identifier: "lessonForm.where", boxed: true)
            }
            Section {
                Button { submit() } label: { Text(saving ? "Creating…" : "Create lesson").frame(maxWidth: .infinity) }
                    .buttonStyle(.borderedProminent)
                    .controlSize(.large)
                    .disabled(saving)
                    .accessibilityIdentifier("lessonForm.submit")
            }
        }
        .onAppear { applyInitial() }
    }

    private func applyInitial() {
        guard !appliedInitial else { return }
        appliedInitial = true
        if let initialDate, let initialTime, let at = Zoned.date(initialDate, initialTime, timeZone: timezone) {
            day = at
            starts = at
        } else if let initialDate, let at = Zoned.date(initialDate, "12:00", timeZone: timezone) {
            day = at
        }
    }
}
