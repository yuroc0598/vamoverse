import PhotosUI
import SwiftUI
import VamoKit

enum OfferingKind: String, Hashable {
    case coaching, hitting
}

struct HourCell: Hashable, Codable {
    let day: Int
    let hour: Int
}

struct OfferingsDraftStore {
    struct Drafts: Codable {
        var price: String? = nil
        var duration: Int? = nil
        var groupOn: Bool? = nil
        var groupPlayers: String? = nil
        var groupPrice: String? = nil
        var cells: Set<HourCell>? = nil
        var courtText: String? = nil
        var gapHours: Int? = nil
        var gapMinutes: Int? = nil
        var venmoOn: Bool? = nil
        var venmoHandle: String? = nil
        var zelleOn: Bool? = nil
        var zelleContact: String? = nil
        var cardOn: Bool? = nil
        var cashOn: Bool? = nil
        var window: Int? = nil
        var windowMore: Bool? = nil
        var fee: Int? = nil
        var bio: String? = nil
        var certs: String? = nil
    }

    static func load(userId: String, offering: OfferingKind) -> Drafts? {
        guard let data = UserDefaults.standard.data(forKey: "offerings.drafts.\(userId).\(offering.rawValue)") else { return nil }
        return try? JSONDecoder().decode(Drafts.self, from: data)
    }

    static func save(_ drafts: Drafts, userId: String, offering: OfferingKind) {
        guard let data = try? JSONEncoder().encode(drafts) else { return }
        UserDefaults.standard.set(data, forKey: "offerings.drafts.\(userId).\(offering.rawValue)")
    }

    static func clear(userId: String, offering: OfferingKind) {
        UserDefaults.standard.removeObject(forKey: "offerings.drafts.\(userId).\(offering.rawValue)")
    }
}

struct OfferingsSetupEntry: View {
    let account: Account
    @Environment(SessionStore.self) private var session
    @Environment(Navigator.self) private var navigator
    @Environment(Toasts.self) private var toasts
    @Environment(\.dismiss) private var dismiss
    @State private var settings: ProviderSettings?
    @State private var flow: CoachSetupFlow?
    @State private var takesCash = false
    @State private var failed = false
    @State private var routePath: [OfferingsRoute] = []

    var body: some View {
        switch routePath.last {
        case .wizard(let kind):
            if let settings {
                OfferingsWizard(offering: kind, settings: settings, flow: flow, takesCash: takesCash, userId: account.userId, rootBack: { routePath = [] })
            } else {
                entryBody
            }
        case .nextSteps:
            OfferingsNextSteps(account: account, onBack: { routePath = [] })
        case nil:
            entryBody
        }
    }

    private var entryBody: some View {
        EPPageScreen(title: nil, header: { EPPageHeader(title: "Offerings setup", back: { dismiss() }) }) {
            VStack(alignment: .leading, spacing: 12) {
                if let settings {
                    entryHead(settings)
                    entryStarts(settings)
                    entrySkip
                } else if failed {
                    Text("Couldn't load your coaching profile.").foregroundStyle(SagePaint.secondaryText)
                } else {
                    ProgressView().frame(maxWidth: .infinity, alignment: .center)
                }
                Spacer(minLength: 0)
            }
            .padding(.horizontal, 16)
            .padding(.vertical, 16)
        }
        .navigationBarBackButtonHidden(true)
        .task { await load() }
    }

    private func entryHead(_ settings: ProviderSettings) -> some View {
        let both = settings.offersCoaching && settings.offersHitting
        return VStack(alignment: .leading, spacing: 4) {
            Text(both ? "Two offerings, same 5 steps each" : "Offerings, courts, availability").font(.system(size: 17, weight: .bold))
            Text(both ? "Set up one, then the other. You can edit both later." : "Five steps. You can edit them later.")
                .font(.subheadline)
                .foregroundStyle(SagePaint.secondaryText)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    @ViewBuilder private func entryStarts(_ settings: ProviderSettings) -> some View {
        if settings.offersCoaching && settings.offersHitting {
            entryStart("Set up coaching", .coaching, id: "offering.entry.start.coaching")
            entryStart("Set up paid hitting", .hitting, id: "offering.entry.start.hitting")
        } else {
            entryStart("Start setup", settings.offersHitting ? .hitting : .coaching, id: "offering.entry.start")
        }
    }

    private func entryStart(_ label: String, _ kind: OfferingKind, id: String) -> some View {
        Button { routePath.append(.wizard(kind)) } label: { Text(label).frame(maxWidth: .infinity) }
            .buttonStyle(EPButtonStyle(role: .primary))
            .accessibilityIdentifier(id)
    }

    @ViewBuilder private var entrySkip: some View {
        if navigator.resume?.link != nil {
            Button {
                navigator.open(navigator.resume?.link ?? .coachCalendar(view: nil, player: nil), isProvider: true)
            } label: { Text("Skip").frame(maxWidth: .infinity) }
                .buttonStyle(EPButtonStyle(role: .secondary))
                .accessibilityIdentifier("offering.entry.skip")
        } else {
            Button { routePath.append(.nextSteps) } label: { Text("Skip").frame(maxWidth: .infinity) }
                .buttonStyle(EPButtonStyle(role: .secondary))
                .accessibilityIdentifier("offering.entry.skip")
        }
    }

    private func load() async {
        failed = false
        guard let loaded: ProviderSettings = try? await session.api.run(.getCoachSettings, NoInput()) else {
            failed = true
            return
        }
        settings = loaded
        flow = try? await session.api.run(.getCoachSetupSteps, NoInput())
        if let paid: GetPaid = try? await session.api.run(.getPayMethods, NoInput()) { takesCash = paid.takesCash }
    }
}

private enum OfferingsRoute: Hashable {
    case wizard(OfferingKind)
    case nextSteps
}

struct OfferingsWizard: View {
    let offering: OfferingKind
    let settings: ProviderSettings
    let flow: CoachSetupFlow?
    let userId: String
    let editMode: Bool
    let rootBack: (() -> Void)?
    @Environment(SessionStore.self) private var session
    @Environment(Navigator.self) private var navigator
    @Environment(Toasts.self) private var toasts
    @Environment(\.dismiss) private var dismiss
    @State private var path: [Int]
    @State private var current: ProviderSettings
    @State private var duration: Int
    @State private var price = ""
    @State private var groupOn = false
    @State private var groupPlayers = ""
    @State private var groupPrice = ""
    @State private var window = 24
    @State private var windowMore = false
    @State private var fee = 100
    @State private var venmoOn = false
    @State private var venmoHandle = ""
    @State private var zelleOn = false
    @State private var zelleContact = ""
    @State private var cardOn = false
    @State private var cashOn = false
    @State private var cashInitial = false
    @State private var bio = ""
    @State private var certs = ""
    @State private var myCerts: [Certification] = []
    @State private var certsLoaded = false
    @State private var photoShown = false
    @State private var camera = false
    @State private var picking = false
    @State private var picked: PhotosPickerItem?
    @State private var avatar: UIImage?
    @State private var cells: Set<HourCell> = []
    @State private var dragPaint: Bool?
    @State private var courts: [Court] = []
    @State private var courtText = ""
    @State private var courtFinderShown = false
    @State private var gapHours = 0
    @State private var gapMinutes = 0
    @State private var hoursLoaded = false
    @State private var carriedHours: [CoachHourBlock] = []
    @State private var saving = false
    @State private var navigated: Set<Int> = []

    init(offering: OfferingKind, settings: ProviderSettings, flow: CoachSetupFlow?, takesCash: Bool, startStep: Int? = nil, userId: String, editMode: Bool = false, rootBack: (() -> Void)? = nil) {
        self.offering = offering
        self.settings = settings
        self.flow = flow
        self.userId = userId
        self.editMode = editMode
        self.rootBack = rootBack
        _current = State(initialValue: settings)
        let draft = OfferingsDraftStore.load(userId: userId, offering: offering)
        let start = startStep ?? Self.firstMissing(offering: offering, settings: settings, flow: flow)
        _path = State(initialValue: start > 1 ? Array(2...start) : [])
        _duration = State(initialValue: draft?.duration ?? (offering == .coaching ? (settings.privateMinutes ?? 60) : (settings.hittingMinutes ?? 90)))
        _price = State(initialValue: draft?.price ?? Self.dollars(offering == .coaching ? settings.ratePrivateCents : settings.rateHittingCents))
        _groupPlayers = State(initialValue: draft?.groupPlayers ?? (settings.groupCapacity.map(String.init) ?? ""))
        _groupPrice = State(initialValue: draft?.groupPrice ?? Self.dollars(settings.rateGroupCents))
        _groupOn = State(initialValue: draft?.groupOn ?? (settings.rateGroupCents != nil))
        let savedWindow = draft?.window ?? settings.cancelWindowHours
        _window = State(initialValue: [12, 24, 48].contains(savedWindow) ? savedWindow : 24)
        _windowMore = State(initialValue: draft?.windowMore ?? (savedWindow == 48))
        let late = settings.lateCancelFeePct, noShow = settings.noShowFeePct
        _fee = State(initialValue: draft?.fee ?? (late == noShow && [0, 50, 100].contains(late) ? late : 100))
        _venmoOn = State(initialValue: draft?.venmoOn ?? (settings.payHow.venmoHandle != nil))
        _venmoHandle = State(initialValue: draft?.venmoHandle ?? (settings.payHow.venmoHandle.map { "@\($0)" } ?? ""))
        _zelleOn = State(initialValue: draft?.zelleOn ?? (settings.payHow.zelleContact != nil))
        _zelleContact = State(initialValue: draft?.zelleContact ?? (settings.payHow.zelleContact ?? ""))
        _cardOn = State(initialValue: draft?.cardOn ?? settings.chargesEnabled)
        _cashOn = State(initialValue: draft?.cashOn ?? takesCash)
        _cashInitial = State(initialValue: takesCash)
        _bio = State(initialValue: draft?.bio ?? (settings.bio ?? ""))
        _certs = State(initialValue: draft?.certs ?? "")
        _navigated = State(initialValue: [start])
    }

    static func firstMissing(offering: OfferingKind, settings: ProviderSettings, flow: CoachSetupFlow?) -> Int {
        let rate = offering == .coaching ? settings.ratePrivateCents : settings.rateHittingCents
        let minutes = offering == .coaching ? settings.privateMinutes : settings.hittingMinutes
        return SetupResume.firstMissingStep(rateCents: rate, minutes: minutes, missing: flow?.missing ?? [])
    }

    static func dollars(_ cents: Int?) -> String {
        guard let cents else { return "" }
        return cents % 100 == 0 ? String(cents / 100) : String(format: "%.2f", Double(cents) / 100)
    }

    static func cents(_ text: String) -> Int? {
        let cleaned = text.replacingOccurrences(of: "$", with: "").trimmingCharacters(in: .whitespaces)
        guard !cleaned.isEmpty, let value = Double(cleaned), value >= 0 else { return nil }
        return Int((value * 100).rounded())
    }

    var body: some View {
        stepView(path.last ?? 1)
            .id(path.last ?? 1)
            .navigationBarBackButtonHidden(true)
            .toolbar(.hidden, for: .navigationBar)
            .onDisappear { saveDraft() }
    }

    private func stepView(_ step: Int) -> some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 0) {
                OfferingsStepHeader(title: title(step), step: step, back: goBack)
                VStack(alignment: .leading, spacing: 16) {
                    switch step {
                    case 1: offerStep
                    case 2: hoursStep
                    case 3: payStep
                    case 4: cancelStep
                    default: profileStep
                    }
                }
                .padding(.horizontal, 16)
                .padding(.vertical, 16)
            }
        }
        .scrollDismissesKeyboard(.interactively)
        .dismissKeyboardOnTapOutside()
        .navigationBarBackButtonHidden(true)
        .toolbar(.hidden, for: .navigationBar)
    }

    private func title(_ step: Int) -> String {
        switch step {
        case 1: return "What I offer"
        case 2: return "Bookable hours"
        case 3: return "How I get paid"
        case 4: return "Cancel rule"
        default: return "My profile"
        }
    }

    private func goBack() {
        if !path.isEmpty { path.removeLast() }
        else if let rootBack { rootBack() }
        else { dismiss() }
    }

    private func saveDraft() {
        let v = navigated
        OfferingsDraftStore.save(.init(price: v.contains(1) ? price : nil, duration: v.contains(1) ? duration : nil,
                                       groupOn: v.contains(1) ? groupOn : nil, groupPlayers: v.contains(1) ? groupPlayers : nil, groupPrice: v.contains(1) ? groupPrice : nil,
                                       cells: v.contains(2) ? cells : nil, courtText: v.contains(2) ? courtText : nil,
                                       gapHours: v.contains(2) ? gapHours : nil, gapMinutes: v.contains(2) ? gapMinutes : nil,
                                       venmoOn: v.contains(3) ? venmoOn : nil, venmoHandle: v.contains(3) ? venmoHandle : nil,
                                       zelleOn: v.contains(3) ? zelleOn : nil, zelleContact: v.contains(3) ? zelleContact : nil,
                                       cardOn: v.contains(3) ? cardOn : nil, cashOn: v.contains(3) ? cashOn : nil,
                                       window: v.contains(4) ? window : nil, windowMore: v.contains(4) ? windowMore : nil, fee: v.contains(4) ? fee : nil,
                                       bio: v.contains(5) ? bio : nil, certs: v.contains(5) ? certs : nil),
                               userId: userId, offering: offering)
    }

    private func clearStep(_ step: Int) {
        navigated.remove(step)
        var draft = OfferingsDraftStore.load(userId: userId, offering: offering) ?? .init()
        switch step {
        case 1: draft.price = nil; draft.duration = nil; draft.groupOn = nil; draft.groupPlayers = nil; draft.groupPrice = nil
        case 2: draft.cells = nil; draft.courtText = nil; draft.gapHours = nil; draft.gapMinutes = nil
        case 3: draft.venmoOn = nil; draft.venmoHandle = nil; draft.zelleOn = nil; draft.zelleContact = nil; draft.cardOn = nil; draft.cashOn = nil
        case 4: draft.window = nil; draft.windowMore = nil; draft.fee = nil
        default: break
        }
        OfferingsDraftStore.save(draft, userId: userId, offering: offering)
    }

    private var durations: [Int] {
        offering == .coaching ? [30, 45, 60, 90] : [60, 90, 120]
    }

    private var offerStep: some View {
        Group {
            Text(offering == .coaching ? "Private lesson" : "Paid hitting").font(.system(size: 15, weight: .semibold))
            HStack(spacing: 8) {
                ForEach(durations, id: \.self) { minutes in
                    EPChip(title: "\(minutes) min", selected: duration == minutes) { duration = minutes }
                        .accessibilityIdentifier("offering.step1.duration.\(minutes)")
                }
            }
            FormField("Price", text: $price, prompt: "80", keyboard: .decimalPad, identifier: "offering.step1.price", boxed: true)
            if offering == .coaching {
                Toggle("Group lessons", isOn: $groupOn)
                    .toggleStyle(VamoToggleStyle())
                    .font(.system(size: 17))
                    .accessibilityIdentifier("offering.step1.group")
                if groupOn {
                    FormField("Players", text: $groupPlayers, prompt: "2", keyboard: .numberPad, identifier: "offering.step1.players", boxed: true)
                    FormField("Price per player", text: $groupPrice, prompt: "55", keyboard: .decimalPad, identifier: "offering.step1.groupPrice", boxed: true)
                }
            }
            Button(saving ? "Saving…" : "Next") { Task { await saveOffer() } }
                .buttonStyle(EPButtonStyle(role: .primary))
                .disabled(saving)
                .accessibilityIdentifier("offering.step1.next")
        }
    }

    private func saveOffer() async {
        guard let rateCents = Self.cents(price) else {
            toasts.warn("Add a price.", seconds: 6)
            return
        }
        if offering == .coaching && groupOn {
            let players = Int(groupPlayers.trimmingCharacters(in: .whitespaces))
            guard let players, (2...40).contains(players), Self.cents(groupPrice) != nil else {
                toasts.warn("Add a group size and per-player price.", seconds: 6)
                return
            }
        }
        saving = true
        defer { saving = false }
        var input = ProviderUpdateInput(current)
        if offering == .coaching {
            input.ratePrivateCents = rateCents
            input.privateMinutes = duration
            input.rateGroupCents = groupOn ? Self.cents(groupPrice) : nil
            input.groupCapacity = groupOn ? Int(groupPlayers.trimmingCharacters(in: .whitespaces)) : nil
        } else {
            input.rateHittingCents = rateCents
            input.hittingMinutes = duration
        }
        guard await perform(session, toasts, { () async throws(APIError) in try await session.api.run(.updateCoachSettings, input) }) != nil else { return }
        if let fresh: ProviderSettings = try? await session.api.run(.getCoachSettings, NoInput()) { current = fresh }
        clearStep(1)
        navigated.insert(2)
        path.append(2)
    }

    private var hoursStep: some View {
        Group {
            Text("Tap or drag to mark your bookable hours.").font(.subheadline).foregroundStyle(SagePaint.secondaryText)
            HStack(spacing: 8) {
                EPChip(title: "Weekdays 3–8 PM", selected: false) { addPreset(days: [0, 1, 2, 3, 4], hours: Array(15...19)) }
                    .accessibilityIdentifier("offering.step2.preset.weekdays")
                EPChip(title: "Sat 8 AM–12 PM", selected: false) { addPreset(days: [5], hours: Array(8...11)) }
                    .accessibilityIdentifier("offering.step2.preset.sat")
                EPChip(title: "Clear", selected: false) { cells = [] }
                    .accessibilityIdentifier("offering.step2.preset.clear")
            }
            hoursGrid
            if !cells.isEmpty {
                Text(Self.hoursSummary(cells)).font(.subheadline).foregroundStyle(SagePaint.secondaryText)
            }
            if !carriedHours.isEmpty {
                Text("You also have hours outside this list. They stay as they are.").font(.subheadline).foregroundStyle(SagePaint.secondaryText)
            }
            Text("Courts").font(.system(size: 15, weight: .semibold))
            courtChips
            HStack(spacing: 8) {
                FormField("Add a court", text: $courtText, prompt: "Add a court", identifier: "offering.step2.courtField", boxed: true)
                Button("Add") { endEditingThen { Task { await addCourtText() } } }
                    .font(.system(size: 15, weight: .semibold))
                    .foregroundStyle(EP.green)
                    .accessibilityIdentifier("offering.step2.courtAdd")
            }
            Text("You can change these later in Settings, under Home courts.").font(.subheadline).foregroundStyle(SagePaint.secondaryText)
            Text(offering == .coaching ? "Time between lessons" : "Time between sessions").font(.system(size: 15, weight: .semibold))
            gapBlock
            Button(saving ? "Saving…" : "Next") { Task { await saveHours() } }
                .buttonStyle(EPButtonStyle(role: .primary))
                .disabled(saving)
                .accessibilityIdentifier("offering.step2.next")
        }
        .sheet(isPresented: $courtFinderShown) {
            FindCourtSheet(scope: "offering", useSaved: { _ in Task { await reloadCourts() } }, usePlace: { found in Task { await addFoundCourt(found) } })
        }
        .task { await loadHours() }
    }

    private var hoursGrid: some View {
        let days = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]
        return VStack(spacing: 3) {
            HStack(spacing: 3) {
                Color.clear.frame(width: 44, height: 18)
                ForEach(0..<7) { day in
                    Text(days[day]).font(.system(size: 12)).foregroundStyle(SagePaint.secondaryText).frame(width: 40)
                }
            }
            hourRows
        }
    }

    private var hourRows: some View {
        VStack(spacing: 3) {
            ForEach(6...20, id: \.self) { hour in
                HStack(spacing: 3) {
                    Text(Self.hourLabel(hour)).font(.system(size: 12)).foregroundStyle(SagePaint.secondaryText).frame(width: 44, alignment: .trailing)
                    ForEach(0..<7) { day in
                        let on = cells.contains(HourCell(day: day, hour: hour))
                        Button { toggleCell(day: day, hour: hour) } label: {
                            RoundedRectangle(cornerRadius: 4)
                                .fill(on ? EP.green : EP.white)
                                .frame(width: 40, height: 28)
                                .overlay(RoundedRectangle(cornerRadius: 4).stroke(on ? Color.clear : EP.hairline))
                        }
                        .buttonStyle(.plain)
                        .accessibilityIdentifier("offering.step2.cell.\(day).\(hour)")
                    }
                }
            }
        }
        .highPriorityGesture(
            DragGesture(minimumDistance: 4)
                .onChanged { value in
                    guard let cell = cellAt(value.location) else { return }
                    if dragPaint == nil { dragPaint = !cells.contains(cell) }
                    if dragPaint == true { cells.insert(cell) } else { cells.remove(cell) }
                }
                .onEnded { _ in dragPaint = nil }
        )
    }

    private func cellAt(_ location: CGPoint) -> HourCell? {
        let day = Int((location.x - 47) / 43)
        let hour = 6 + Int(location.y / 31)
        guard (0..<7).contains(day), (6...20).contains(hour) else { return nil }
        return HourCell(day: day, hour: hour)
    }

    private func toggleCell(day: Int, hour: Int) {
        let cell = HourCell(day: day, hour: hour)
        if cells.contains(cell) { cells.remove(cell) } else { cells.insert(cell) }
    }

    private func addPreset(days: [Int], hours: [Int]) {
        for day in days { for hour in hours { cells.insert(HourCell(day: day, hour: hour)) } }
    }

    static func hourLabel(_ hour: Int) -> String {
        switch hour {
        case 12: return "12 PM"
        case 0...11: return "\(hour == 0 ? 12 : hour) AM"
        default: return "\(hour - 12) PM"
        }
    }

    static func hoursSummary(_ cells: Set<HourCell>) -> String {
        let dayNames = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]
        var byDay: [Int: [Int]] = [:]
        for cell in cells { byDay[cell.day, default: []].append(cell.hour) }
        var groups: [[Int]: [Int]] = [:]
        for (day, hours) in byDay {
            groups[hours.sorted(), default: []].append(day)
        }
        return groups.map { hours, indices in
            "\(dayRange(indices.sorted().map { dayNames[$0] })) \(hoursRange(hours))"
        }.sorted().joined(separator: ", ")
    }

    static func dayRange(_ names: [String]) -> String {
        guard names.count > 1 else { return names.first ?? "" }
        let order = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]
        let indices = names.compactMap(order.firstIndex).sorted()
        guard indices.count == names.count, let first = indices.first, let last = indices.last, last - first + 1 == indices.count else { return names.joined(separator: ", ") }
        return "\(names.first ?? "")–\(names.last ?? "")"
    }

    static func hoursRange(_ hours: [Int]) -> String {
        let ranges = contiguousRanges(hours.sorted())
        return ranges.map { start, end in
            rangeLabel(start: start, end: end + 1)
        }.joined(separator: ", ")
    }

    static func rangeLabel(start: Int, end: Int) -> String {
        let startMeridiem = start < 12 ? "AM" : "PM"
        let endMeridiem = end < 12 || end == 24 ? "AM" : "PM"
        let startNum = start % 12 == 0 ? 12 : start % 12
        let endNum = end % 12 == 0 ? 12 : end % 12
        if startMeridiem == endMeridiem { return "\(startNum)–\(endNum) \(endMeridiem)" }
        return "\(startNum) \(startMeridiem)–\(endNum) \(endMeridiem)"
    }

    static func contiguousRanges(_ hours: [Int]) -> [(Int, Int)] {
        var ranges: [(Int, Int)] = []
        for hour in hours {
            if let last = ranges.last, last.1 + 1 == hour { ranges[ranges.count - 1] = (last.0, hour) }
            else { ranges.append((hour, hour)) }
        }
        return ranges
    }

    private var courtChips: some View {
        HStack(spacing: 8) {
            ForEach(courts) { court in
                EPChip(title: court.name, selected: true) {}
                    .accessibilityIdentifier("offering.step2.court.\(court.id)")
            }
            EPChip(title: "More ▾", selected: false) { courtFinderShown = true }
                .accessibilityIdentifier("offering.step2.courtMore")
        }
    }

    private var gapBlock: some View {
        Group {
            Text(gapTotal == 0 ? "None" : Self.gapWords(hours: gapHours, minutes: gapMinutes))
                .font(.system(size: 20, weight: .bold))
                .frame(maxWidth: .infinity, alignment: .center)
            HStack(spacing: 24) {
                Picker("Hours", selection: $gapHours) {
                    ForEach(0...2, id: \.self) { Text("\($0) h").tag($0) }
                }
                .pickerStyle(.wheel)
                .frame(maxWidth: .infinity)
                .accessibilityIdentifier("offering.step2.gapHours")
                Picker("Minutes", selection: $gapMinutes) {
                    ForEach(Array(stride(from: 0, through: 55, by: 5)), id: \.self) { Text("\($0) min").tag($0) }
                }
                .pickerStyle(.wheel)
                .frame(maxWidth: .infinity)
                .accessibilityIdentifier("offering.step2.gapMinutes")
            }
            .frame(height: 120)
            if gapTotal == 0 {
                Text(offering == .coaching ? "Lessons can follow each other without a break." : "Sessions can follow each other without a break.")
                    .font(.subheadline).foregroundStyle(SagePaint.secondaryText)
            }
        }
    }

    private var gapTotal: Int { gapHours * 60 + gapMinutes }

    static func gapWords(hours: Int, minutes: Int) -> String {
        if hours > 0 && minutes > 0 { return "\(hours) h \(minutes) min" }
        if hours > 0 { return "\(hours) h" }
        return "\(minutes) min"
    }

    private func loadHours() async {
        guard !hoursLoaded else { return }
        hoursLoaded = true
        await reloadCourts()
        let draft = OfferingsDraftStore.load(userId: userId, offering: offering)
        if let text = draft?.courtText { courtText = text }
        if let draftCells = draft?.cells {
            cells = draftCells
            gapHours = draft?.gapHours ?? 0
            gapMinutes = draft?.gapMinutes ?? 0
            return
        }
        guard let state: CoachHoursState = try? await session.api.run(.getHours, NoInput()) else { return }
        gapHours = state.gapMinutes / 60
        gapMinutes = state.gapMinutes % 60
        var kept: [CoachHourBlock] = []
        for saved in state.hours {
            guard let start = Int(saved.startTime.prefix(2)), let end = Int(saved.endTime.prefix(2)) else { continue }
            let day = (saved.weekday + 6) % 7
            if start < 6 || end > 21 {
                kept.append(CoachHourBlock(weekday: saved.weekday, startTime: saved.startTime, endTime: saved.endTime, courtId: saved.courtId))
                continue
            }
            for hour in start..<end { cells.insert(HourCell(day: day, hour: hour)) }
        }
        carriedHours = kept
    }

    private func reloadCourts() async {
        if let loaded: [Court] = try? await session.api.allPages(.listCourts, NoInput()) { courts = loaded }
    }

    private func addCourtText() async {
        let trimmed = courtText.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return }
        let input = CourtInput(name: trimmed, address: nil, notes: nil, bookingUrl: nil, bookingNote: nil)
        guard let added: Court = await perform(session, toasts, { () async throws(APIError) in try await session.api.run(.addCourt, input) }) else { return }
        courts.append(added)
        courtText = ""
    }

    private func addFoundCourt(_ found: FoundCourt) async {
        let input = CourtInput(name: found.name, address: found.address, notes: nil, bookingUrl: nil, bookingNote: nil, latitude: found.latitude, longitude: found.longitude, placeId: found.placeId)
        guard let added: Court = await perform(session, toasts, { () async throws(APIError) in try await session.api.run(.addCourt, input) }) else { return }
        if !courts.contains(where: { $0.id == added.id }) { courts.append(added) }
    }

    private func saveHours() async {
        guard !cells.isEmpty else {
            toasts.warn("Mark at least one hour.", seconds: 6)
            return
        }
        guard !courts.isEmpty else {
            toasts.warn("Pick a court.", seconds: 6)
            return
        }
        saving = true
        defer { saving = false }
        var blocks = carriedHours
        var byDay: [Int: [Int]] = [:]
        for cell in cells { byDay[cell.day, default: []].append(cell.hour) }
        for (day, hours) in byDay {
            for (start, end) in Self.contiguousRanges(hours.sorted()) {
                blocks.append(CoachHourBlock(weekday: (day + 1) % 7, startTime: String(format: "%02d:00", start), endTime: String(format: "%02d:00", end + 1)))
            }
        }
        let input = SetHoursInput(hours: blocks, gapMinutes: gapTotal)
        guard await perform(session, toasts, { () async throws(APIError) in try await session.api.run(.setHours, input) }) != nil else { return }
        clearStep(2)
        navigated.insert(3)
        path.append(3)
    }

    private var payStep: some View {
        Group {
            Text("Players see these when they pay you. Pick at least one.").font(.subheadline).foregroundStyle(SagePaint.secondaryText)
            Toggle("Venmo", isOn: $venmoOn)
                .toggleStyle(VamoToggleStyle())
                .accessibilityIdentifier("offering.step3.venmo")
            if venmoOn {
                FormField("Venmo", text: $venmoHandle, prompt: "@my-name", capitalization: .none, autocorrect: false, identifier: "offering.step3.venmoHandle", boxed: true)
            }
            Toggle("Zelle", isOn: $zelleOn)
                .toggleStyle(VamoToggleStyle())
                .accessibilityIdentifier("offering.step3.zelle")
            if zelleOn {
                FormField("Zelle", text: $zelleContact, prompt: "you@example.com", keyboard: .emailAddress, capitalization: .none, autocorrect: false, identifier: "offering.step3.zelleContact", boxed: true)
            }
            Toggle("Card", isOn: $cardOn)
                .toggleStyle(VamoToggleStyle())
                .disabled(current.chargesEnabled)
                .accessibilityIdentifier("offering.step3.card")
            Text("Add your bank after setup. It takes about 5 minutes.").font(.subheadline).foregroundStyle(SagePaint.secondaryText)
            Toggle("Cash at court", isOn: $cashOn)
                .toggleStyle(VamoToggleStyle())
                .accessibilityIdentifier("offering.step3.cash")
            Button(saving ? "Saving…" : "Next") { Task { await savePay() } }
                .buttonStyle(EPButtonStyle(role: .primary))
                .disabled(saving)
                .accessibilityIdentifier("offering.step3.next")
        }
    }

    private func savePay() async {
        guard PayHowMethodInput.hasPayableWay(venmoOn: venmoOn, zelleOn: zelleOn, cardOn: cardOn, cashOn: cashOn, chargesEnabled: current.chargesEnabled) else {
            if cardOn {
                toasts.warn("Connect a bank account to take card payments.", seconds: 6)
            } else {
                toasts.warn("Pick at least one way to get paid.", seconds: 6)
            }
            return
        }
        let venmo = trimmedHandle(venmoHandle)
        let zelle = trimmed(zelleContact)
        if (venmoOn && venmo == nil) || (zelleOn && zelle == nil) {
            toasts.warn("Add your Venmo or Zelle.", seconds: 6)
            return
        }
        saving = true
        defer { saving = false }
        let saves = PayHowMethodInput.nextSaves(venmoOn: venmoOn, venmo: venmo, zelleOn: zelleOn, zelle: zelle, cashOn: cashOn, cashInitial: cashInitial, payHow: current.payHow)
        for change in saves {
            guard await perform(session, toasts, { () async throws(APIError) in try await session.api.run(.updatePayMethods, PayHowMethodInput(change)) }) != nil else { return }
        }
        if let fresh: ProviderSettings = try? await session.api.run(.getCoachSettings, NoInput()) { current = fresh }
        cashInitial = cashOn
        clearStep(3)
        navigated.insert(4)
        path.append(4)
    }

    private func trimmed(_ text: String) -> String? {
        let t = text.trimmingCharacters(in: .whitespacesAndNewlines)
        return t.isEmpty ? nil : t
    }

    private func trimmedHandle(_ text: String) -> String? {
        trimmed(text).map { $0.hasPrefix("@") ? String($0.dropFirst()) : $0 }.flatMap { $0.isEmpty ? nil : $0 }
    }

    private var cancelStep: some View {
        Group {
            Text("Free to cancel until").font(.system(size: 15, weight: .semibold))
            HStack(spacing: 8) {
                EPChip(title: "12 hours before", selected: window == 12) { window = 12 }
                    .accessibilityIdentifier("offering.step4.window.12")
                EPChip(title: "24 hours before", selected: window == 24) { window = 24 }
                    .accessibilityIdentifier("offering.step4.window.24")
                if windowMore {
                    EPChip(title: "48 hours before", selected: window == 48) { window = 48 }
                        .accessibilityIdentifier("offering.step4.window.48")
                } else {
                    EPChip(title: "More ▾", selected: false) { windowMore = true }
                        .accessibilityIdentifier("offering.step4.more")
                }
            }
            Text("After that, or a no-show").font(.system(size: 15, weight: .semibold))
            HStack(spacing: 8) {
                EPChip(title: "Full price", selected: fee == 100) { fee = 100 }
                    .accessibilityIdentifier("offering.step4.fee.full")
                EPChip(title: "Half", selected: fee == 50) { fee = 50 }
                    .accessibilityIdentifier("offering.step4.fee.half")
                EPChip(title: "Nothing", selected: fee == 0) { fee = 0 }
                    .accessibilityIdentifier("offering.step4.fee.nothing")
            }
            Text(cancelExample).font(.subheadline).foregroundStyle(SagePaint.secondaryText)
            Button(saving ? "Saving…" : "Next") { Task { await saveCancel(skip: false) } }
                .buttonStyle(EPButtonStyle(role: .primary))
                .disabled(saving)
                .accessibilityIdentifier("offering.step4.next")
            if !editMode {
                Button { Task { await saveCancel(skip: true) } } label: {
                    Text("Skip")
                        .font(.system(size: 17, weight: .semibold))
                        .foregroundStyle(EP.green)
                        .frame(maxWidth: .infinity, minHeight: 44)
                        .contentShape(Rectangle())
                }
                    .buttonStyle(.plain)
                    .disabled(saving)
                    .accessibilityIdentifier("offering.step4.skip")
            }
        }
    }

    private var cancelExample: String {
        let feeWords = fee == 100 ? "the full price" : fee == 50 ? "half the price" : "nothing"
        return "Free to cancel until \(window) hours before. After that, they pay \(feeWords)."
    }

    private func saveCancel(skip: Bool) async {
        saving = true
        defer { saving = false }
        var input = ProviderUpdateInput(current)
        if skip {
            input.cancelWindowHours = 24
            input.lateCancelFeePct = 100
            input.noShowFeePct = 100
        } else {
            input.cancelWindowHours = window
            input.lateCancelFeePct = fee
            input.noShowFeePct = fee
        }
        guard await perform(session, toasts, { () async throws(APIError) in try await session.api.run(.updateCoachSettings, input) }) != nil else { return }
        if let fresh: ProviderSettings = try? await session.api.run(.getCoachSettings, NoInput()) { current = fresh }
        clearStep(4)
        navigated.insert(5)
        path.append(5)
    }

    private var profileStep: some View {
        Group {
            HStack(spacing: 12) {
                Button { photoShown = true } label: {
                    ZStack(alignment: .bottomTrailing) {
                        if let avatar {
                            Image(uiImage: avatar).resizable().scaledToFill().frame(width: 56, height: 56).clipShape(Circle())
                        } else {
                            ZStack {
                                Circle().fill(EP.tintMint).frame(width: 56, height: 56)
                                Text(initials(current.displayName)).font(.system(size: 20, weight: .semibold)).foregroundStyle(EP.green)
                            }
                        }
                        Image(systemName: "camera.fill").font(.system(size: 12)).foregroundStyle(Color.white)
                            .frame(width: 24, height: 24).background(Circle().fill(Color.primary))
                    }
                }
                .buttonStyle(.plain)
                .accessibilityIdentifier("offering.step5.photo")
                Text("Add a photo so people know who they’re meeting.").font(.subheadline).foregroundStyle(SagePaint.secondaryText)
            }
            FormField("Bio", text: $bio, prompt: "What I teach and who I like to work with", multiline: true, identifier: "offering.step5.bio", boxed: true)
            FormField("Certifications", text: $certs, prompt: "USPTA, PTR…", capitalization: .words, identifier: "offering.step5.certs", boxed: true)
            Button(saving ? "Saving…" : "Finish") { Task { await saveProfile(skip: false) } }
                .buttonStyle(EPButtonStyle(role: .primary))
                .disabled(saving)
                .accessibilityIdentifier("offering.step5.finish")
            if !editMode {
                Button { Task { await saveProfile(skip: true) } } label: {
                    Text("Skip")
                        .font(.system(size: 17, weight: .semibold))
                        .foregroundStyle(EP.green)
                        .frame(maxWidth: .infinity, minHeight: 44)
                        .contentShape(Rectangle())
                }
                    .buttonStyle(.plain)
                    .disabled(saving)
                    .accessibilityIdentifier("offering.step5.skip")
            }
        }
        .sheet(isPresented: $photoShown) {
            VStack(spacing: 16) {
                Button("Take a photo") { photoShown = false; camera = true }
                    .accessibilityIdentifier("offering.step5.camera")
                Button("Choose from library") { photoShown = false; picking = true }
                    .accessibilityIdentifier("offering.step5.library")
                Button("Cancel", role: .cancel) { photoShown = false }
            }
            .padding(24)
            .presentationDetents([.medium])
        }
        .fullScreenCover(isPresented: $camera) {
            CameraPicker(onImage: { image in
                camera = false
                Task { await uploadPhoto(image) }
            }, onCancel: { camera = false })
            .ignoresSafeArea()
        }
        .photosPicker(isPresented: $picking, selection: $picked, matching: .images)
        .onChange(of: picked) { _, item in
            guard let item else { return }
            picked = nil
            Task {
                guard let data = try? await item.loadTransferable(type: Data.self) else { return }
                await sendPhotoData(data)
            }
        }
        .task {
            guard !certsLoaded else { return }
            certsLoaded = true
            await reloadCerts()
        }
    }

    private func initials(_ name: String) -> String {
        let parts = name.split(separator: " ")
        return ((parts.first?.first.map(String.init) ?? "") + (parts.dropFirst().first?.first.map(String.init) ?? ""))
    }

    private func uploadPhoto(_ image: UIImage) async {
        guard let data = image.jpegData(compressionQuality: 0.9) else { return }
        avatar = image
        await sendPhotoData(data)
    }

    private func sendPhotoData(_ data: Data) async {
        guard let base64 = Optional(data.base64EncodedString()), !base64.isEmpty else { return }
        do {
            _ = try await sendPhoto(api: session.api, playerId: nil, base64: base64)
        } catch {
            toasts.warn("The photo didn’t upload. Try again.", seconds: 6)
        }
    }

    private func reloadCerts() async {
        if let loaded: [Certification] = try? await session.api.allPages(.listCertifications, NoInput()) {
            myCerts = loaded
            if certs.isEmpty && OfferingsDraftStore.load(userId: userId, offering: offering)?.certs == nil {
                certs = loaded.map(\.name).joined(separator: ", ")
            }
        }
    }

    private func saveProfile(skip: Bool) async {
        if !skip {
            saving = true
            defer { saving = false }
            let trimmedBio = bio.trimmingCharacters(in: .whitespacesAndNewlines)
            if trimmedBio != (current.bio ?? "") {
                var input = ProviderUpdateInput(current)
                input.bio = trimmedBio
                guard await perform(session, toasts, { () async throws(APIError) in try await session.api.run(.updateCoachSettings, input) }) != nil else { return }
            }
            await reloadCerts()
            let wanted = certs.split(separator: ",").map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }.filter { !$0.isEmpty }
            var remaining = myCerts
            var renames: [(Certification, String)] = []
            var creates: [String] = []
            for name in wanted {
                if let index = remaining.firstIndex(where: { CertNameMatch.normalized($0.name) == CertNameMatch.normalized(name) }) {
                    remaining.remove(at: index)
                } else if let index = remaining.firstIndex(where: { CertNameMatch.isRename(from: $0.name, to: name) }) {
                    renames.append((remaining.remove(at: index), name))
                } else {
                    creates.append(name)
                }
            }
            for (cert, name) in renames {
                let input = CertificationInput(id: cert.id, name: name, level: cert.level, yearEarned: cert.yearEarned, expiresOn: cert.expiresOn, proofUrl: cert.proofUrl)
                guard await perform(session, toasts, { () async throws(APIError) in try await session.api.run(.changeCertification, input) }) != nil else { return }
            }
            for name in creates {
                let input = CertificationInput(id: nil, name: name, level: nil, yearEarned: nil, expiresOn: nil, proofUrl: nil)
                guard await perform(session, toasts, { () async throws(APIError) in try await session.api.run(.addCertification, input) }) != nil else { return }
            }
            for cert in remaining {
                guard await perform(session, toasts, { () async throws(APIError) in try await session.api.run(.removeCertification, CertificationIdInput(certificationId: cert.id)) }) != nil else { return }
            }
        }
        await finish()
    }

    private func finish() async {
        OfferingsDraftStore.clear(userId: userId, offering: offering)
        if editMode {
            toasts.success("Saved.")
            dismiss()
            return
        }
        let fresh: ProviderSettings? = try? await session.api.run(.getCoachSettings, NoInput())
        let settings = fresh ?? current
        let otherUndone: Bool
        if offering == .coaching {
            otherUndone = settings.offersHitting && (settings.rateHittingCents == nil || settings.hittingMinutes == nil)
        } else {
            otherUndone = settings.offersCoaching && (settings.ratePrivateCents == nil || settings.privateMinutes == nil)
        }
        if otherUndone {
            if let rootBack { rootBack() } else { dismiss() }
            return
        }
        toasts.success(offering == .coaching ? "You’re set up. People can book your available lessons now." : "You’re set up. People can book your available sessions now.")
        navigator.open(navigator.resume?.link ?? .coachCalendar(view: nil, player: nil), isProvider: true)
    }
}

private struct OfferingsStepHeader: View {
    let title: String
    let step: Int
    let back: () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack {
                Button(action: back) {
                    Image(systemName: "chevron.left")
                        .font(.system(size: 17, weight: .semibold))
                        .foregroundStyle(Color.primary)
                        .frame(width: 44, height: 44)
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Back")
                .accessibilityIdentifier("offering.back")
                Spacer(minLength: 0)
                Text(title).font(.system(size: 17, weight: .bold))
                Spacer(minLength: 0)
                Color.clear.frame(width: 44, height: 44)
            }
            Text("Step \(step) of 5").font(.subheadline).foregroundStyle(SagePaint.secondaryText)
            GeometryReader { proxy in
                ZStack(alignment: .leading) {
                    RoundedRectangle(cornerRadius: 2).fill(EP.hairline).frame(height: 4)
                    RoundedRectangle(cornerRadius: 2).fill(EP.green).frame(width: proxy.size.width * CGFloat(step) / 5, height: 4)
                }
            }
            .frame(height: 4)
        }
        .padding(.horizontal, 16)
        .padding(.bottom, 8)
    }
}

struct OfferingsNextSteps: View {
    let account: Account
    let onBack: (() -> Void)?
    @Environment(SessionStore.self) private var session
    @Environment(Navigator.self) private var navigator
    @Environment(\.dismiss) private var dismiss
    @State private var share: MePage.Row.Share?

    private var family: SetupNext? { navigator.setupNext?.userId == account.userId ? navigator.setupNext : nil }

    var body: some View {
        EPPageScreen(title: nil, header: { EPPageHeader(title: "Next steps", back: { if let onBack { onBack() } else { dismiss() } }) }) {
            VStack(alignment: .leading, spacing: 16) {
                if let family { SetupNextRows(next: family) { navigator.open($0, isProvider: true) } }
                Button { if let onBack { onBack() } else { dismiss() } } label: {
                    HStack(spacing: 12) {
                        VStack(alignment: .leading, spacing: 2) {
                            Text("Finish setup").font(.system(size: 17, weight: .semibold))
                            Text("Add your rates, courts and availability.").font(.subheadline).foregroundStyle(SagePaint.secondaryText)
                        }
                        Spacer(minLength: 0)
                        Image(systemName: "chevron.right").foregroundStyle(EP.hairline)
                    }
                    .padding(.vertical, 10)
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityIdentifier("offering.next.finish")
                Group {
                    if let share, let url = URL(string: share.url) {
                        ShareLink(item: url, message: Text(share.text)) {
                            HStack(spacing: 12) {
                                VStack(alignment: .leading, spacing: 2) {
                                    Text("Share my profile").font(.system(size: 17, weight: .semibold))
                                    Text("Show your QR code or send an invite.").font(.subheadline).foregroundStyle(SagePaint.secondaryText)
                                }
                                Spacer(minLength: 0)
                                Image(systemName: "chevron.right").foregroundStyle(EP.hairline)
                            }
                            .padding(.vertical, 10)
                        }
                        .buttonStyle(.plain)
                        .accessibilityIdentifier("offering.next.share")
                    }
                }
                Button("Open Chat") { navigator.open(.messages, isProvider: true) }
                    .buttonStyle(EPButtonStyle(role: .secondary))
                    .accessibilityIdentifier("offering.next.chat")
                Spacer(minLength: 0)
            }
            .padding(.horizontal, 16)
            .padding(.vertical, 16)
        }
        .navigationBarBackButtonHidden(true)
        .task {
            if share == nil, let page: MePage = try? await session.api.run(.getMePage, NoInput()) {
                share = MeLayout(page).share
            }
        }
    }
}

struct OfferingsDirectView: View {
    let account: Account
    let offering: OfferingKind
    let stepKey: String?
    let edit: Bool
    @Environment(SessionStore.self) private var session
    @State private var settings: ProviderSettings?
    @State private var flow: CoachSetupFlow?
    @State private var takesCash = false
    @State private var failed = false

    var body: some View {
        Group {
            if let settings {
                OfferingsWizard(offering: offering, settings: settings, flow: flow, takesCash: takesCash,
                                startStep: stepKey.flatMap(Self.stepNumber), userId: account.userId, editMode: edit)
            } else if failed {
                Text("Couldn't load your coaching profile.").foregroundStyle(SagePaint.secondaryText)
            } else {
                ProgressView()
            }
        }
        .task {
            guard let loaded: ProviderSettings = try? await session.api.run(.getCoachSettings, NoInput()) else {
                failed = true
                return
            }
            let steps: CoachSetupFlow? = try? await session.api.run(.getCoachSetupSteps, NoInput())
            let paid: GetPaid? = try? await session.api.run(.getPayMethods, NoInput())
            flow = steps
            if let paid { takesCash = paid.takesCash }
            settings = loaded
        }
    }

    static func stepNumber(_ key: String) -> Int? {
        switch key {
        case "offer": return 1
        case "hours": return 2
        case "pay": return 3
        case "cancel": return 4
        case "page": return 5
        default: return nil
        }
    }
}

struct OfferingsResumeView: View {
    let account: Account
    @Environment(SessionStore.self) private var session
    @State private var settings: ProviderSettings?
    @State private var flow: CoachSetupFlow?
    @State private var takesCash = false
    @State private var failed = false

    var body: some View {
        Group {
            if let settings {
                OfferingsWizard(offering: Self.firstOffering(settings: settings), settings: settings, flow: flow, takesCash: takesCash, userId: account.userId)
            } else if failed {
                Text("Couldn't load your coaching profile.").foregroundStyle(SagePaint.secondaryText)
            } else {
                ProgressView()
            }
        }
        .task {
            guard let loaded: ProviderSettings = try? await session.api.run(.getCoachSettings, NoInput()) else {
                failed = true
                return
            }
            let steps: CoachSetupFlow? = try? await session.api.run(.getCoachSetupSteps, NoInput())
            let paid: GetPaid? = try? await session.api.run(.getPayMethods, NoInput())
            flow = steps
            if let paid { takesCash = paid.takesCash }
            settings = loaded
        }
    }

    static func firstOffering(settings: ProviderSettings) -> OfferingKind {
        if settings.offersCoaching && (settings.ratePrivateCents == nil || settings.privateMinutes == nil) { return .coaching }
        if settings.offersHitting && (settings.rateHittingCents == nil || settings.hittingMinutes == nil) { return .hitting }
        return settings.offersCoaching ? .coaching : .hitting
    }
}

struct OfferingsSetupCard: View {
    let flow: CoachSetupFlow
    @Environment(Navigator.self) private var navigator

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text("Finish setup so people can book you.").font(.system(size: 15))
                .accessibilityIdentifier("offering.card")
            Button("Set up") { navigator.open(.onboarding(step: "offerings", direct: true), isProvider: true) }
                .buttonStyle(EPButtonStyle(role: .primary))
                .accessibilityIdentifier("offering.card.setup")
        }
    }
}
