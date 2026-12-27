import SwiftUI
import VamoKit

struct DrawScreen: View {
    let eventId: String
    let optionId: String
    @Environment(SessionStore.self) private var session
    @Environment(Toasts.self) private var toasts
    @State private var format = "single_elimination"
    @State private var seeding = "rating"
    @State private var scheduling: MatchView?
    @State private var scoring: MatchView?
    @State private var busy = false

    var body: some View {
        Loaded(load: load) { state, reload in
            switch state {
            case .noDraw(let detail): noDraw(detail, reload)
            case .draw(let draw): drawList(draw, reload)
            }
        }
        .navigationTitle("Draw")
        .navigationBarTitleDisplayMode(.inline)
        .scrollDismissesKeyboard(.interactively)
        .dismissKeyboardOnTapOutside()
    }

    enum State: Sendable {
        case draw(DrawView)
        case noDraw(EventDetail)
    }

    private func load() async throws(APIError) -> State {
        do throws(APIError) {
            return .draw(try await session.api.run(.getDraw, DrawInput(eventId: eventId, optionId: optionId)))
        } catch where error.code == "not_found" {
            return .noDraw(try await session.api.run(.getHostedEvent, EventIdInput(eventId: eventId)))
        }
    }

    @ViewBuilder
    private func noDraw(_ detail: EventDetail, _ reload: @escaping @MainActor () async -> Void) -> some View {
        let option = detail.options.first { $0.id == optionId }
        List {
            Section {
                Text(option?.label ?? "").font(.title3.bold())
                Text(Labels.shared.drawStatus("none") + (option?.division.map { " · \($0.entries) " + ($0.entries == 1 ? "entry" : "entries") } ?? "")).font(.subheadline).foregroundStyle(SagePaint.secondaryText)
                if let unpaired = option?.division?.unpaired, unpaired > 0 { Text(Labels.shared.draw("unpaired")).font(.subheadline).foregroundStyle(SagePaint.attention) }
            }
            if detail.permissions.canRunDraw == true { controls(hasRounds: false, status: "none", reload) }
        }
        .disabled(busy)
        .refreshable { await reload() }
    }

    @ViewBuilder
    private func controls(hasRounds: Bool, status: String, _ reload: @escaping @MainActor () async -> Void) -> some View {
        Section {
            Picker("Format", selection: $format) {
                Text(Labels.shared.drawFormat("single_elimination")).tag("single_elimination")
                Text(Labels.shared.drawFormat("round_robin")).tag("round_robin")
            }
            Picker("Seeding", selection: $seeding) {
                Text(Labels.shared.draw("seedingRating")).tag("rating")
                Text(Labels.shared.draw("seedingRandom")).tag("random")
            }
            Button(hasRounds ? Labels.shared.draw("regenerate") : Labels.shared.draw("generate")) {
                Task { await run(reload, "Draft draw made") { () async throws(APIError) in _ = try await session.api.run(.makeDraw, GenerateDrawInput(optionId: optionId, format: format, seeding: seeding)) } }
            }
            .accessibilityIdentifier("draw.generate")
            if status == "draft" && hasRounds {
                Button(Labels.shared.draw("publish")) {
                    Task { await run(reload, "Draw published; players were told") { () async throws(APIError) in _ = try await session.api.run(.publishDraw, OptionIdInput(optionId: optionId)) } }
                }
                .buttonStyle(EPProminent())
                .accessibilityIdentifier("draw.publish")
            }
        } header: { SageCopy {
            Text("Run the draw")
        } } footer: { SageCopy {
            Text("Players are told when the draw is published and when their match time changes. Adjust seeds by hand on the website.")
        } }
    }

    @ViewBuilder
    private func drawList(_ draw: DrawView, _ reload: @escaping @MainActor () async -> Void) -> some View {
            List {
                Section {
                    Text(draw.divisionLabel).font(.title3.bold())
                    Text("\(Labels.shared.drawFormat(draw.format)) · \(Labels.shared.drawStatus(draw.status))")
                        .font(.subheadline).foregroundStyle(SagePaint.secondaryText)
                }
                if draw.permissions.canRunDraw && draw.status != "published" {
                    controls(hasRounds: !draw.rounds.isEmpty, status: draw.status, reload)
                }
                if let standings = draw.standings, !standings.isEmpty {
                    Section(header: SageHeader("Standings")) {
                        ForEach(standings) { s in
                            HStack {
                                Text("\(s.rank). \(s.entry.label)")
                                Spacer()
                                Text("\(s.wins)–\(s.losses) · sets \(s.setsWon)–\(s.setsLost) · Games \(s.gamesWon)–\(s.gamesLost)").font(.caption).foregroundStyle(SagePaint.secondaryText)
                            }
                            .font(.subheadline)
                        }
                    }
                }
                ForEach(draw.rounds) { round in
                    Section(header: SageHeader(round.label)) {
                        ForEach(round.matches) { match in
                            MatchRow(match: match, timeZone: draw.timezone, canScore: draw.permissions.canScore,
                                     schedule: { scheduling = match }, score: { scoring = match })
                        }
                    }
                }
                if draw.rounds.isEmpty {
                    Section(header: SageHeader("Entries")) {
                        if draw.entries.isEmpty { Text("No entries yet.").font(.subheadline).foregroundStyle(SagePaint.secondaryText) }
                        ForEach(draw.entries) { entry in Text(entry.label).font(.subheadline) }
                    }
                }
            }
            .disabled(busy)
            .refreshable { await reload() }
            .sheet(item: $scheduling) { match in ScheduleMatchSheet(match: match, timeZone: draw.timezone) { scheduling = nil; Task { await reload() } } }
            .sheet(item: $scoring) { match in ResultSheet(match: match) { scoring = nil; Task { await reload() } } }
    }

    private func run(_ reload: @escaping @MainActor () async -> Void, _ success: String? = nil, _ action: @MainActor () async throws(APIError) -> Void) async {
        busy = true
        defer { busy = false }
        if await perform(session, toasts, action) != nil {
            if let success { toasts.success(success) }
            await reload()
        }
    }
}

private enum MatchStatusText {
    static func label(_ status: String) -> String {
        switch status {
        case "pending": "Time and court to be set"
        case "scheduled": "Scheduled"
        case "completed": "Played"
        default: "Time and court to be set"
        }
    }
}

private struct MatchRow: View {
    let match: MatchView
    let timeZone: String
    let canScore: Bool
    let schedule: () -> Void
    let score: () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            side(match.a, won: match.winner == "a")
            side(match.b, won: match.winner == "b")
            HStack(spacing: 8) {
                if let label = match.scoreLabel { Text(label).font(.caption.weight(.medium)) }
                if let when = match.startsAt { Text(VamoFormat.dateTime(when, timeZone: timeZone)).font(.caption).foregroundStyle(SagePaint.secondaryText) }
                if let court = match.courtLabel { Text(court).font(.caption).foregroundStyle(SagePaint.secondaryText) }
                if match.scoreLabel == nil && match.startsAt == nil {
                    Text(MatchStatusText.label(match.status)).font(.caption).foregroundStyle(SagePaint.secondaryText)
                }
            }
            if canScore && match.a?.isBye != true && match.b?.isBye != true && match.a != nil && match.b != nil {
                HStack {
                    Button("Time and court", action: schedule)
                    Button("Time, court, result", action: score)
                }
                .buttonStyle(.bordered).controlSize(.small)
            }
        }
        .padding(.vertical, 2)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("match.\(match.id)")
    }

    private func side(_ entry: DrawEntry?, won: Bool) -> some View {
        HStack(spacing: 6) {
            if let seed = entry?.seed { Text("[\(seed)]").font(.caption).foregroundStyle(SagePaint.secondaryText) }
            Text(entry?.label ?? Labels.shared.draw("tbd")).fontWeight(won ? .semibold : .regular).foregroundStyle(entry == nil ? .secondary : .primary)
            if entry?.noPhotos?.contains(true) == true { StatusBadge(text: Labels.shared.photoNo, variant: "warning") }
        }
        .font(.subheadline)
    }
}

private struct ScheduleMatchSheet: View {
    let match: MatchView
    let timeZone: String
    let done: () -> Void
    @Environment(SessionStore.self) private var session
    @Environment(Toasts.self) private var toasts
    @State private var hasTime = true
    @State private var when = Date()
    @State private var court = ""

    var body: some View {
        NavigationStack {
            Form {
                Toggle("Set a time", isOn: $hasTime)
                    .toggleStyle(VamoToggleStyle())
                if hasTime { FormDateTimeRow(label: "Starts", selection: $when, components: [.date, .hourAndMinute], timeZone: TimeZone(identifier: timeZone) ?? .current).environment(\.timeZone, TimeZone(identifier: timeZone) ?? .current) }
                FormField("Court (optional)", text: $court, prompt: "Court 3", capitalization: .none, autocorrect: false)
            }
            .sagePush()
            .navigationTitle("Time and court")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel", action: done) }
                ToolbarItem(placement: .confirmationAction) { Button("Save time and court") { Task { await save() } } }
            }
            .onAppear {
                if let start = match.startsAt { when = start } else { hasTime = true }
                court = match.courtLabel ?? ""
            }
        }
    }

    private func save() async {
        let label = court.trimmingCharacters(in: .whitespaces)
        if await perform(session, toasts, { () async throws(APIError) in
            _ = try await session.api.run(.scheduleMatch, ScheduleMatchInput(matchId: match.id, startsAt: hasTime ? when : nil, courtLabel: label.isEmpty ? nil : label))
        }) != nil {
            toasts.success("Saved; both sides are told")
            done()
        }
    }
}

private struct ResultSheet: View {
    let match: MatchView
    let done: () -> Void
    @Environment(SessionStore.self) private var session
    @Environment(Toasts.self) private var toasts
    @State private var outcome = "completed"
    @State private var winner = "a"
    @State private var sets: [(a: String, b: String, tb: String)] = [("", "", ""), ("", "", "")]
    @State private var matchTiebreak = false
    @State private var mtbA = ""
    @State private var mtbB = ""

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    Picker("Winner", selection: $winner) {
                        Text(match.a?.label ?? "A").tag("a")
                        Text(match.b?.label ?? "B").tag("b")
                    }
                    Picker("Outcome", selection: $outcome) {
                        ForEach(["completed", "retired", "walkover", "default"], id: \.self) { Text(Labels.shared.matchOutcome($0)).tag($0) }
                    }
                }
                if match.status == "completed" {
                    Section { Button(role: .destructive) { Task { await clear() } } label: { Text("Clear result").foregroundStyle(SagePaint.destructive) } }
                }
                if outcome != "walkover" {
                    Section {
                        Text("For example 6-4 3-6 [10-8]").font(.caption).foregroundStyle(SagePaint.secondaryText)
                    }
                    Section(header: SageHeader("Sets (\(match.a?.label ?? "A") – \(match.b?.label ?? "B"))")) {
                        ForEach(sets.indices, id: \.self) { i in
                            HStack {
                                KeypadField(label: "A", placeholder: "A", text: $sets[i].a, alignment: .natural, keyboard: .numberPad)
                                Text("–")
                                KeypadField(label: "B", placeholder: "B", text: $sets[i].b, alignment: .natural, keyboard: .numberPad)
                                KeypadField(label: "Tiebreak", placeholder: "Tiebreak", text: $sets[i].tb, alignment: .natural, keyboard: .numberPad)
                            }
                        }
                        Button("Add a set") { sets.append(("", "", "")) }
                        Toggle("Match tiebreak", isOn: $matchTiebreak)
                            .toggleStyle(VamoToggleStyle())
                        if matchTiebreak {
                            HStack {
                                KeypadField(label: "A", placeholder: "A", text: $mtbA, alignment: .natural, keyboard: .numberPad)
                                Text("–")
                                KeypadField(label: "B", placeholder: "B", text: $mtbB, alignment: .natural, keyboard: .numberPad)
                            }
                        }
                    }
                }
            }
            .sagePush()
            .navigationTitle("Score")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel", action: done) }
                ToolbarItem(placement: .confirmationAction) { Button("Save result") { Task { await save() } } }
            }
            .onAppear {
                if let given = match.sets { sets = given.map { (String($0.a), String($0.b), $0.tiebreak.map(String.init) ?? "") } }
                if let w = match.winner { winner = w }
                if let o = match.outcome { outcome = o }
                if let t = match.matchTiebreak { matchTiebreak = true; mtbA = String(t.a); mtbB = String(t.b) }
            }
        }
    }

    private func clear() async {
        if await perform(session, toasts, { () async throws(APIError) in _ = try await session.api.run(.clearMatchResult, MatchIdInput(matchId: match.id)) }) != nil {
            toasts.success("Result cleared")
            done()
        }
    }

    private func save() async {
        let played = sets.compactMap { s -> MatchView.SetScore? in
            guard let a = Int(s.a), let b = Int(s.b) else { return nil }
            return MatchView.SetScore(a: a, b: b, tiebreak: Int(s.tb))
        }
        let tiebreak = matchTiebreak ? Int(mtbA).flatMap { a in Int(mtbB).map { MatchView.Tiebreak(a: a, b: $0) } } : nil
        let input = MatchResultInput(matchId: match.id, outcome: outcome, winner: winner, sets: outcome == "walkover" ? nil : played, matchTiebreak: outcome == "walkover" ? nil : tiebreak)
        if await perform(session, toasts, { () async throws(APIError) in _ = try await session.api.run(.setMatchResult, input) }) != nil {
            toasts.success("Result saved")
            done()
        }
    }
}
