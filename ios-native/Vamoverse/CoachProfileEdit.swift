import SwiftUI
import VamoKit

struct CoachPricesScreen: View {
    let account: Account
    @Environment(SessionStore.self) private var session
    @Environment(Navigator.self) private var navigator

    struct Data: Sendable {
        let settings: ProviderSettings
        let packs: [OwnPackage]
    }

    var body: some View {
        Loaded(load: { () async throws(APIError) in
            Data(settings: try await session.api.run(.getCoachSettings, NoInput()),
                 packs: try await session.api.allPages(.listPackages, NoInput()))
        }, reloadsOnDataChange: false) { data, reload in
            VStack(spacing: 0) {
                EditProfileBackHeader(title: data.settings.offersCoaching ? "Lessons and prices" : "Hitting and prices", back: { navigator.pop() })
                CoachPricesContent(data: data, reload: reload)
            }
        }
        .toolbar(.hidden, for: .navigationBar)
    }
}

private struct CoachPricesContent: View {
    let data: CoachPricesScreen.Data
    let reload: @MainActor () async -> Void
    @Environment(SessionStore.self) private var session
    @Environment(Navigator.self) private var navigator
    @State private var priced: CoachRate?
    @State private var adding = false
    @State private var juniorShown = false

    private var hittingOnly: Bool { !data.settings.offersCoaching }

    private var rates: [CoachRate] { CoachRates.rates(data.settings) }

    private var set: [CoachRate] { rates.filter { $0.cents != nil } }

    private var missing: [CoachRate] { rates.filter { $0.cents == nil } }

    private var juniorLength: Int { data.settings.privateMinutes ?? 60 }

    private var juniorMissing: Bool { !hittingOnly && data.settings.rateJuniorPrivateCents == nil }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 0) {
                EPGroupedCard {
                    ForEach(Array(set.enumerated()), id: \.element.id) { index, rate in
                        if index > 0 { EPCardDivider() }
                        Button { priced = rate } label: {
                            HStack(spacing: 8) {
                                Text(CoachRates.title(rate)).font(.system(size: 17)).foregroundStyle(EP.ink)
                                Spacer(minLength: 8)
                                Text(CoachRates.value(rate)).font(.system(size: 15)).foregroundStyle(SagePaint.secondaryText)
                                Image(systemName: "chevron.right").font(.footnote.weight(.semibold)).foregroundStyle(SagePaint.secondaryText).accessibilityHidden(true)
                            }
                            .frame(minHeight: 52)
                            .contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                        .accessibilityIdentifier("prices.row.\(rate.kind)")
                    }
                    if let juniorCents = data.settings.rateJuniorPrivateCents {
                        if !set.isEmpty { EPCardDivider() }
                        Button { juniorShown = true } label: {
                            HStack(spacing: 8) {
                                Text("Junior private \(juniorLength) min").font(.system(size: 17)).foregroundStyle(EP.ink)
                                Spacer(minLength: 8)
                                Text(VamoFormat.money(juniorCents)).font(.system(size: 15)).foregroundStyle(SagePaint.secondaryText)

                                Image(systemName: "chevron.right").font(.footnote.weight(.semibold)).foregroundStyle(SagePaint.secondaryText).accessibilityHidden(true)
                            }
                            .frame(minHeight: 52)
                            .contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                        .accessibilityIdentifier("prices.row.junior")
                    }
                    if !missing.isEmpty || juniorMissing {
                        if !set.isEmpty || data.settings.rateJuniorPrivateCents != nil { EPCardDivider() }
                        Button { adding = true } label: {
                            HStack(spacing: 8) {
                                Text("+ Add a price").font(.system(size: 17)).foregroundStyle(EP.ink)
                                Spacer(minLength: 8)
                                Image(systemName: "chevron.right").font(.footnote.weight(.semibold)).foregroundStyle(SagePaint.secondaryText).accessibilityHidden(true)
                            }
                            .frame(minHeight: 52)
                            .contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)

                        .accessibilityIdentifier("prices.add")
                    }
                }
                .padding(.horizontal, 16)
                Text(hittingOnly ? "Hitting packs" : "Lesson packs")
                    .font(.system(size: 17, weight: .semibold)).foregroundStyle(EP.ink)
                    .padding(.horizontal, 18)
                    .padding(.top, 16)
                    .padding(.bottom, 8)
                    .accessibilityAddTraits(.isHeader)
                EPGroupedCard {
                    ForEach(Array(data.packs.enumerated()), id: \.element.id) { index, pack in
                        if index > 0 { EPCardDivider() }
                        NavigationLink(value: AppLink.packEditor(id: pack.id, hittingOnly: hittingOnly)) {
                            HStack(spacing: 8) {
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(pack.name).font(.system(size: 17)).foregroundStyle(EP.ink)
                                    Text("\(pack.credits) \(hittingOnly ? "sessions" : "lessons") · \(CoachPriceRow.packKinds(pack.kinds))").font(.system(size: 13)).foregroundStyle(SagePaint.secondaryText)
                                }
                                Spacer(minLength: 8)
                                Text(VamoFormat.money(pack.priceCents)).font(.system(size: 15)).foregroundStyle(SagePaint.secondaryText)
                                Image(systemName: "chevron.right").font(.footnote.weight(.semibold)).foregroundStyle(SagePaint.secondaryText).accessibilityHidden(true)
                            }
                            .frame(minHeight: 52)
                            .contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                        .accessibilityIdentifier("prices.pack.\(pack.id)")
                    }
                    if !data.packs.isEmpty { EPCardDivider() }
                    NavigationLink(value: AppLink.packEditor(id: nil, hittingOnly: hittingOnly)) {
                        HStack(spacing: 8) {
                            Text("+ New pack").font(.system(size: 17)).foregroundStyle(EP.ink)
                            Spacer(minLength: 8)
                            Image(systemName: "chevron.right").font(.footnote.weight(.semibold)).foregroundStyle(SagePaint.secondaryText).accessibilityHidden(true)
                        }
                        .frame(minHeight: 52)
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .accessibilityIdentifier("prices.newPack")
                }
                .padding(.horizontal, 16)
                EPGroupedCard {
                    NavigationLink(value: hittingOnly ? AppLink.hitting() : AppLink.lessons()) {
                        HStack(spacing: 8) {
                            Text(hittingOnly ? "All hitting and packs" : "All lessons and packs").font(.system(size: 17)).foregroundStyle(EP.ink)
                            Spacer(minLength: 8)
                            Image(systemName: "chevron.right").font(.footnote.weight(.semibold)).foregroundStyle(SagePaint.secondaryText).accessibilityHidden(true)
                        }
                        .frame(minHeight: 52)
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .accessibilityIdentifier("prices.all")
                }
                .padding(.horizontal, 16)
                .padding(.top, 12)
            }
            .padding(.bottom, 24)
        }
        .refreshable { await reload() }
        .sheet(item: $priced) { rate in
            CoachPriceSheet(rate: rate, cancelWindowHours: data.settings.cancelWindowHours, reload: reload)
        }
        .sheet(isPresented: $adding) {
            CoachAddPriceSheet(missing: missing, juniorMissing: juniorMissing, juniorLength: juniorLength, settings: data.settings, reload: reload)
        }
        .sheet(isPresented: $juniorShown) {
            CoachJuniorPriceSheet(settings: data.settings, lengthMinutes: juniorLength, reload: reload)

        }
    }
}

private enum CoachPriceRow {

    static func packKinds(_ kinds: [String]) -> String {
        PackKinds.words(kinds)
    }
}

private struct CoachPriceSheet: View {
    let rate: CoachRate
    let cancelWindowHours: Int
    let reload: @MainActor () async -> Void
    @Environment(SessionStore.self) private var session
    @Environment(Toasts.self) private var toasts
    @Environment(\.dismiss) private var dismiss
    @State private var price: String
    @State private var error: String?
    @State private var saving = false
    @State private var confirmingRemove = false

    init(rate: CoachRate, cancelWindowHours: Int, reload: @escaping @MainActor () async -> Void) {
        self.rate = rate
        self.cancelWindowHours = cancelWindowHours
        self.reload = reload
        _price = State(initialValue: rate.cents.map(CoachRates.fill) ?? "")
    }

    private var group: Bool { CoachRates.perPlayer(rate.kind) }

    var body: some View {
        NavigationStack {
            VStack(spacing: 0) {
                HStack {
                    Text(CoachRates.title(rate)).font(.system(size: 20, weight: .bold)).foregroundStyle(EP.ink)
                    Spacer()
                    Button("Close") { dismiss() }.foregroundStyle(EP.green)
                        .accessibilityIdentifier("prices.sheet.close")
                }
                .padding(.horizontal, 16)
                .padding(.vertical, 12)
                .background(EP.tintMint)
                ScrollView {
                    VStack(alignment: .leading, spacing: 12) {
                        Text(group ? "Price per player" : "Price").font(.subheadline.weight(.semibold)).foregroundStyle(EP.ink)
                        EPFieldBox(focused: false) {
                            KeypadField(label: "Price", text: $price, alignment: .natural, keyboard: .decimalPad, identifier: "prices.sheet.price")
                                .frame(minHeight: 44)
                        }
                        if let error {
                            Text(error).font(.footnote).foregroundStyle(SagePaint.error)
                                .accessibilityIdentifier("prices.sheet.error")
                        }
                        if rate.kind == "private" || rate.kind == "hitting", let minutes = rate.minutes {
                            HStack {
                                Text("Length").font(.subheadline).foregroundStyle(SagePaint.secondaryText)
                                Spacer()
                                Text("\(minutes) min").font(.subheadline).foregroundStyle(EP.ink)
                            }
                            .accessibilityElement(children: .combine)
                            .accessibilityIdentifier("prices.sheet.length")
                        }
                        Text(CoachRates.cancelNote(hours: cancelWindowHours))
                            .font(.footnote).foregroundStyle(SagePaint.secondaryText)
                            .accessibilityIdentifier("prices.sheet.cancel")
                        Text(CoachRates.keeps)
                            .font(.footnote).foregroundStyle(SagePaint.secondaryText)
                            .accessibilityIdentifier("prices.sheet.keeps")
                        Button { Task { await save() } } label: {
                            Text(saving ? "Saving…" : "Save")
                        }
                            .buttonStyle(EPButtonStyle(role: .primary))
                            .disabled(saving || CoachRates.parseCents(price) == nil)
                            .accessibilityIdentifier("prices.sheet.save")
                        if rate.cents != nil {
                            Button { confirmingRemove = true } label: {
                                Text("Remove")
                                    .font(.system(size: 17, weight: .semibold))
                                    .foregroundStyle(SagePaint.error)
                                    .frame(maxWidth: .infinity, minHeight: 44)
                            }
                                .buttonStyle(.plain)
                                .accessibilityIdentifier("prices.sheet.remove")
                        }
                    }
                    .padding(16)
                }
            }
            .alert("Remove \(CoachRates.title(rate))?", isPresented: $confirmingRemove) {
                Button("Back", role: .cancel) {}
                Button("Remove", role: .destructive) { Task { await remove() } }
            } message: {
                Text(CoachRates.removeBody)
            }
        }
        .onChange(of: price) { _, _ in error = nil }
        .toastLayer(toasts)
    }

    private func save() async {
        if let problem = CoachRates.problem(price) {
            error = problem
            return
        }
        guard let cents = CoachRates.cents(price) else {
            error = CoachRates.needPrice
            return
        }
        saving = true
        defer { saving = false }
        do throws(APIError) {
            _ = try await session.api.run(.updateCoachSettings, CoachRateInput(field: CoachRates.field(rate.kind), cents: cents)) as CoachRateSaved
            session.dataChanged()
            toasts.success(CoachRates.saved)
            await reload()
            dismiss()
        } catch {
            session.handle(error)
            let words = error.plainMessage.trimmingCharacters(in: .whitespacesAndNewlines)
            self.error = words.isEmpty ? "Couldn’t save the price. Try again." : error.plainMessage
        }
    }

    private func remove() async {
        saving = true
        defer { saving = false }
        do throws(APIError) {
            _ = try await session.api.run(.updateCoachSettings, CoachRateInput(field: CoachRates.field(rate.kind), cents: nil)) as CoachRateSaved
            session.dataChanged()
            toasts.success(CoachRates.removed)
            await reload()
            dismiss()
        } catch {
            session.handle(error)
            toasts.error(error)
        }
    }
}

private struct CoachJuniorPriceSheet: View {
    let settings: ProviderSettings
    let lengthMinutes: Int
    let reload: @MainActor () async -> Void
    @Environment(SessionStore.self) private var session
    @Environment(Toasts.self) private var toasts
    @Environment(\.dismiss) private var dismiss
    @State private var price: String
    @State private var error: String?
    @State private var saving = false
    @State private var confirmingRemove = false

    init(settings: ProviderSettings, lengthMinutes: Int, reload: @escaping @MainActor () async -> Void) {
        self.settings = settings
        self.lengthMinutes = lengthMinutes
        self.reload = reload
        _price = State(initialValue: settings.rateJuniorPrivateCents.map { String($0 / 100) } ?? "")
    }

    var body: some View {
        NavigationStack {
            VStack(spacing: 0) {
                HStack {
                    Text("Junior private \(lengthMinutes) min").font(.system(size: 20, weight: .bold)).foregroundStyle(EP.ink)
                    Spacer()
                    Button("Close") { dismiss() }.foregroundStyle(EP.green)
                        .accessibilityIdentifier("prices.junior.close")
                }
                .padding(.horizontal, 16)
                .padding(.vertical, 12)
                .background(EP.tintMint)
                ScrollView {
                    VStack(alignment: .leading, spacing: 12) {
                        Text("Price").font(.subheadline.weight(.semibold)).foregroundStyle(EP.ink)
                        EPFieldBox(focused: false) {
                            KeypadField(label: "Price", text: $price, alignment: .natural, keyboard: .numberPad, identifier: "prices.junior.price")
                                .frame(minHeight: 44)
                        }
                        if let error {
                            Text(error).font(.footnote).foregroundStyle(SagePaint.error)
                                .accessibilityIdentifier("prices.junior.error")
                        }
                        Button { Task { await save() } } label: {
                            Text(saving ? "Saving…" : "Save")
                        }
                            .buttonStyle(EPButtonStyle(role: .primary))
                            .disabled(saving)
                            .accessibilityIdentifier("prices.junior.save")
                        if settings.rateJuniorPrivateCents != nil {
                            Button { confirmingRemove = true } label: {
                                Text("Remove")
                                    .font(.system(size: 17, weight: .semibold))
                                    .foregroundStyle(SagePaint.error)
                                    .frame(maxWidth: .infinity, minHeight: 44)
                            }
                                .buttonStyle(.plain)
                                .accessibilityIdentifier("prices.junior.remove")
                        }
                    }
                    .padding(16)
                }
            }
            .alert("Remove Junior private?", isPresented: $confirmingRemove) {
                Button("Back", role: .cancel) {}
                Button("Remove", role: .destructive) { Task { await clear() } }
            } message: {
                Text("It’s gone from your profile. New bookings can’t use this price. Bookings that already exist don’t change.")
            }
        }
        .onChange(of: price) { _, _ in error = nil }
    }

    private var juniorCents: Int? {
        let digits = price.filter(\.isNumber)
        guard let amount = Int(digits), amount > 0 else { return nil }
        return amount * 100
    }

    private func save() async {
        guard let cents = juniorCents else {
            error = "Enter a price above $0."
            return
        }
        guard cents <= 100000 else {
            error = "That price looks too high. The most is $1,000 per session."
            return
        }
        await store(rate: cents, done: "Saved. New bookings use this price.")
    }

    private func clear() async {
        await store(rate: nil, done: "Removed.")
    }

    private func store(rate: Int?, done: String) async {
        saving = true
        defer { saving = false }
        var input = ProviderUpdateInput(settings)
        input.rateJuniorPrivateCents = rate
        do throws(APIError) {
            _ = try await session.api.run(.updateCoachSettings, input) as Ignored
            session.dataChanged()
            toasts.success(done)
            await reload()
            dismiss()
        } catch {
            session.handle(error)
            let words = error.plainMessage.trimmingCharacters(in: .whitespacesAndNewlines)
            self.error = words.isEmpty ? "Couldn’t save the price. Try again." : error.plainMessage
        }
    }
}

private struct CoachAddPriceSheet: View {
    let missing: [CoachRate]
    let juniorMissing: Bool
    let juniorLength: Int
    let settings: ProviderSettings
    let reload: @MainActor () async -> Void
    @Environment(\.dismiss) private var dismiss
    @State private var kind: CoachRate?
    @State private var junior = false

    var body: some View {
        NavigationStack {
            if let rate = kind {
                CoachPriceSheet(rate: rate, cancelWindowHours: settings.cancelWindowHours, reload: reload)
                    .toolbar(.hidden, for: .navigationBar)
            } else if junior {
                CoachJuniorPriceSheet(settings: settings, lengthMinutes: juniorLength, reload: reload)
                    .toolbar(.hidden, for: .navigationBar)
            } else {
                List {
                    ForEach(missing) { rate in
                        row(CoachRates.title(rate), kind: rate.kind) { kind = rate }
                    }
                    if juniorMissing {
                        row("Junior private \(juniorLength) min", kind: "junior") { junior = true }
                    }
                }
                .navigationTitle("Add a price")
                .navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    ToolbarItem(placement: .cancellationAction) { Button("Close") { dismiss() } }
                }
            }
        }
    }

    private func row(_ title: String, kind: String, choose: @escaping () -> Void) -> some View {
        Button(action: choose) {
            Text(title)
                .font(.system(size: 17)).foregroundStyle(EP.ink)
                .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier("prices.add.\(kind)")
    }
}

struct CoachCredentialsScreen: View {
    @Environment(SessionStore.self) private var session
    @Environment(Navigator.self) private var navigator

    var body: some View {
        VStack(spacing: 0) {
            EditProfileBackHeader(title: "Credentials", back: { navigator.pop() })
            Loaded(load: { () async throws(APIError) in try await session.api.allPages(.listCertifications, NoInput()) as [Certification] }, reloadsOnDataChange: false) { certifications, reload in
                CoachCredentialsContent(certifications: certifications, reload: reload)
            }
        }
        .toolbar(.hidden, for: .navigationBar)
    }
}

private struct CoachCredentialsContent: View {
    let certifications: [Certification]
    let reload: @MainActor () async -> Void
    @State private var editing: Certification?
    @State private var adding = false

    var body: some View {
        ScrollView {
            EPGroupedCard {
                ForEach(Array(certifications.enumerated()), id: \.element.id) { index, c in
                    if index > 0 { EPCardDivider() }
                    Button { editing = c } label: {
                        HStack(spacing: 8) {
                            Text(c.label).font(.system(size: 17)).foregroundStyle(EP.ink)
                            if c.expired {
                                Text("Expired").font(.caption).foregroundStyle(SagePaint.error)
                                    .accessibilityIdentifier("credentials.expired.\(c.id)")
                            }
                            Spacer(minLength: 8)
                            Image(systemName: "chevron.right").font(.footnote.weight(.semibold)).foregroundStyle(SagePaint.secondaryText).accessibilityHidden(true)
                        }
                        .frame(minHeight: 52)
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .accessibilityIdentifier("credentials.row.\(c.id)")
                }
                if !certifications.isEmpty { EPCardDivider() }
                Button { adding = true } label: {
                    HStack(spacing: 8) {
                        Text("+ Add a credential").font(.system(size: 17)).foregroundStyle(EP.ink)
                        Spacer(minLength: 8)
                        Image(systemName: "chevron.right").font(.footnote.weight(.semibold)).foregroundStyle(SagePaint.secondaryText).accessibilityHidden(true)
                    }
                    .frame(minHeight: 52)
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityIdentifier("credentials.add")
            }
            .padding(.horizontal, 16)
            .padding(.top, 12)
            .padding(.bottom, 24)
        }
        .refreshable { await reload() }
        .sheet(isPresented: $adding) {
            CoachCredentialSheet(existing: nil, reload: reload)
        }
        .sheet(item: $editing) { c in
            CoachCredentialSheet(existing: c, reload: reload)
        }
    }
}

private struct CoachCredentialSheet: View {
    let existing: Certification?
    let reload: @MainActor () async -> Void
    @Environment(SessionStore.self) private var session
    @Environment(Toasts.self) private var toasts
    @Environment(\.dismiss) private var dismiss
    @State private var pick: String
    @State private var other = ""
    @State private var level = ""
    @State private var year = ""
    @State private var hasExpiry = false
    @State private var expires = Calendar.current.date(byAdding: .year, value: 1, to: .now) ?? .now
    @State private var proof = ""
    @State private var saving = false
    @State private var error: String?

    private static var names: [String] { Labels.shared.certificationNames }
    private static var picklist: [String] { names.filter { $0 != "Other" } }

    init(existing: Certification?, reload: @escaping @MainActor () async -> Void) {
        self.existing = existing
        self.reload = reload
        if let c = existing {
            let known = Self.picklist.contains(c.name)
            _pick = State(initialValue: known ? c.name : "Other")
            _other = State(initialValue: known ? "" : c.name)
            _level = State(initialValue: c.level ?? "")
            _year = State(initialValue: c.yearEarned.map { String($0) } ?? "")
            if let date = c.expiresOn.flatMap(dateFromCalendarString) {
                _hasExpiry = State(initialValue: true)
                _expires = State(initialValue: date)
            }
            _proof = State(initialValue: c.proofUrl ?? "")
        } else {
            _pick = State(initialValue: Self.picklist.first ?? "Other")
        }
    }

    private var name: String { pick == "Other" ? other.trimmingCharacters(in: .whitespaces) : pick }
    private var yearValue: Int? { Int(year.trimmingCharacters(in: .whitespaces)) }
    private var ready: Bool { !name.isEmpty }

    var body: some View {
        NavigationStack {
            VStack(spacing: 0) {
                HStack {
                    Text(existing == nil ? "Add a credential" : "Edit credential").font(.system(size: 20, weight: .bold)).foregroundStyle(EP.ink)
                    Spacer()
                    Button("Close") { dismiss() }.foregroundStyle(EP.green)
                        .accessibilityIdentifier("credentials.sheet.close")
                }
                .padding(.horizontal, 16)
                .padding(.vertical, 12)
                .background(EP.tintMint)
                ScrollView {
                    VStack(alignment: .leading, spacing: 12) {
                        Text("Credential").font(.subheadline.weight(.semibold)).foregroundStyle(EP.ink)
                        Picker("Credential", selection: $pick) {
                            ForEach(Self.names, id: \.self) { Text($0).tag($0) }
                        }
                        .pickerStyle(.menu)
                        .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
                        .accessibilityIdentifier("credentials.sheet.name")
                        if pick == "Other" {
                            FormField("Name", text: $other, identifier: "credentials.sheet.other")
                        }
                        if name.isEmpty {
                            Text("Enter the credential first.").font(.footnote).foregroundStyle(SagePaint.error)
                                .accessibilityIdentifier("credentials.sheet.nameMissing")
                        }
                        FormField("Level (optional)", text: $level, identifier: "credentials.sheet.level")
                        FormField("Year (optional)", text: $year, keyboard: .numberPad, identifier: "credentials.sheet.year")
                        Toggle("Expires", isOn: $hasExpiry)
                            .toggleStyle(EPToggleStyle())
                            .tint(EP.green)
                            .accessibilityIdentifier("credentials.sheet.hasExpiry")
                        if hasExpiry {
                            FormDateTimeRow(label: "Expires (optional)", selection: $expires)
                        }
                        FormField("Link to proof (optional)", text: $proof, keyboard: .URL, capitalization: .none, autocorrect: false, identifier: "credentials.sheet.proof")
                        if let error {
                            Text(error).font(.footnote).foregroundStyle(SagePaint.error)
                                .accessibilityIdentifier("credentials.sheet.error")
                        }
                        Button(saving ? "Saving…" : "Save") { Task { await save() } }
                            .buttonStyle(EPButtonStyle(role: .primary))
                            .disabled(saving || !ready)
                            .accessibilityIdentifier("credentials.sheet.save")
                        if existing != nil {
                            Button { Task { await remove() } } label: {
                                Text("Remove")
                                    .font(.system(size: 17, weight: .semibold))
                                    .foregroundStyle(SagePaint.error)
                                    .frame(maxWidth: .infinity, minHeight: 44)
                            }
                                .buttonStyle(.plain)
                                .disabled(saving)
                                .accessibilityIdentifier("credentials.sheet.remove")
                        }
                    }
                    .padding(16)
                }
            }
        }
        .toastLayer(toasts)
    }

    private func save() async {
        saving = true
        defer { saving = false }
        let trimmedLevel = level.trimmingCharacters(in: .whitespaces)
        let trimmedProof = proof.trimmingCharacters(in: .whitespaces)
        let input = CertificationInput(id: existing?.id, name: name, level: trimmedLevel.isEmpty ? nil : trimmedLevel, yearEarned: yearValue,
                                       expiresOn: hasExpiry ? calendarDate(expires) : nil, proofUrl: trimmedProof.isEmpty ? nil : trimmedProof)
        do throws(APIError) {
            _ = try await session.api.run(existing == nil ? .addCertification : .changeCertification, input) as Certification
            session.dataChanged()
            toasts.success("Credential saved.")
            await reload()
            dismiss()
        } catch {
            session.handle(error)
            toasts.error(error)
            let words = error.plainMessage.trimmingCharacters(in: .whitespacesAndNewlines)
            self.error = words.isEmpty ? "Couldn’t save the credential. Try again." : error.plainMessage
        }
    }

    private func remove() async {
        guard let existing else { return }
        saving = true
        defer { saving = false }
        do throws(APIError) {
            _ = try await session.api.run(.removeCertification, CertificationIdInput(certificationId: existing.id)) as Ignored
            session.dataChanged()
            toasts.success("Credential removed.")
            await reload()
            dismiss()
        } catch {
            session.handle(error)
            toasts.error(error)
        }
    }
}

struct CoachOpenClassesScreen: View {
    @Environment(SessionStore.self) private var session
    @Environment(Navigator.self) private var navigator

    struct Data: Sendable {
        let offerings: [Offering]
        let camps: [EventCard]
        let days: [EventDaySlot]
        let hiddenEventIds: [String]
        let hiddenOfferingIds: [String]
    }

    var body: some View {
        VStack(spacing: 0) {
            EditProfileBackHeader(title: "Open classes", back: { navigator.pop() })
            Loaded(load: { () async throws(APIError) in
                let settings = try await session.api.run(.getCoachSettings, NoInput()) as ProviderSettings
                let offerings: [Offering] = try await session.api.allPages(.listWeeklySeries, NoInput())
                let schedule = try await session.api.run(.getCoachSchedule, SlugInput(slug: settings.slug))
                let page: MyPageState? = try? await session.api.run(.getCoachPage, NoInput())
                let days: [EventDaySlot] = (try? await session.api.run(.listEventDays, SessionsListInput(days: 120))) ?? []
                return Data(offerings: offerings.filter { $0.kind == "group" },
                            camps: (schedule.events ?? []).filter { $0.kind == "camp" },
                            days: days,
                            hiddenEventIds: page?.hiddenEventIds ?? [],
                            hiddenOfferingIds: page?.hiddenOfferingIds ?? [])
            }, reloadsOnDataChange: false) { data, reload in
                CoachOpenClassesContent(data: data, reload: reload)
            }
        }
        .background(Color(hex: 0xF5F6F6).ignoresSafeArea())
        .toolbar(.hidden, for: .navigationBar)
    }
}

private struct CoachOpenClassesContent: View {
    let data: CoachOpenClassesScreen.Data
    let reload: @MainActor () async -> Void
    @Environment(SessionStore.self) private var session
    @Environment(Toasts.self) private var toasts
    @State private var off: Set<String> = []
    @State private var saving: Set<String> = []

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 0) {
                VStack(spacing: 0) {
                    ForEach(Array(rows.enumerated()), id: \.element.id) { index, row in
                        if index > 0 { EPCardDivider() }
                        HStack(spacing: 8) {
                            VStack(alignment: .leading, spacing: 2) {
                                Text(row.title).font(.system(size: 17)).foregroundStyle(EP.ink)
                                Text(row.sub).font(.system(size: 13)).foregroundStyle(SagePaint.secondaryText)
                            }
                            Spacer(minLength: 8)
                            SwitchButton(on: !off.contains(row.id), action: { Task { await flip(row) } }, label: "\(row.title) on profile")
                                .disabled(saving.contains(row.id))
                                .accessibilityIdentifier("openClasses.switch.\(row.id)")
                        }
                        .frame(minHeight: 60)
                        .accessibilityIdentifier("openClasses.row.\(row.id)")
                    }
                }
                .padding(.horizontal, 16)
                .background(RoundedRectangle(cornerRadius: 16, style: .continuous).fill(Color.white))
                Text("A class that is off here isn’t on your profile. It stays in Find and in Calendar.")
                    .font(.footnote).foregroundStyle(SagePaint.secondaryText)
                    .padding(.horizontal, 18)
                    .padding(.vertical, 10)
                    .accessibilityIdentifier("openClasses.note")
            }
            .padding(.horizontal, 16)
            .padding(.top, 12)
            .padding(.bottom, 24)
        }
        .refreshable { await reload() }
        .onAppear {
            off = Set(data.hiddenEventIds.map { "event:\($0)" } + data.hiddenOfferingIds.map { "offering:\($0)" })
        }
    }

    private struct Row: Identifiable {
        let id: String
        let title: String
        let sub: String
        let offeringId: String?
        let eventId: String?
    }

    private var rows: [Row] {
        var out: [Row] = data.offerings.map { offering in
            Row(id: "offering:\(offering.id)", title: offering.title, sub: CoachOpenClassesLine.text(offering), offeringId: offering.id, eventId: nil)
        }
        out += data.camps.map { camp in
            let sub = CoachOpenClassesLine.campWords(days: data.days.filter { $0.eventId == camp.id })
                ?? CoachOpenClassesLine.fallbackCampWords(startDate: camp.startDate, endDate: camp.endDate, timeZone: camp.timezone)
                ?? ""
            return Row(id: "event:\(camp.id)", title: camp.title, sub: sub, offeringId: nil, eventId: camp.id)
        }
        return out
    }

    private func flip(_ row: Row) async {
        let turningOff = !off.contains(row.id)
        saving.insert(row.id)
        defer { saving.remove(row.id) }
        do throws(APIError) {
            if let offeringId = row.offeringId {
                _ = try await session.api.run(.setOpenClassVisibility, OpenClassVisibilityInput(offeringId: offeringId, visible: !turningOff)) as OpenClassVisibility
            } else if let eventId = row.eventId {
                let input = turningOff ? MyPageUpdateInput(hideEventId: eventId) : MyPageUpdateInput(unhideEventId: eventId)
                _ = try await session.api.run(.updateCoachPage, input) as MyPageState
            }
            if turningOff { off.insert(row.id) } else { off.remove(row.id) }
            session.dataChanged()
        } catch {
            session.handle(error)
            toasts.error(error)
        }
    }
}

private enum CoachOpenClassesLine {
    static let fullDays = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"]
    static let shortDays = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]
    static let months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]

    static func text(_ offering: Offering) -> String {
        let days = (offering.repeatWeekdays ?? []).sorted()
        if !days.isEmpty {
            return dayWords(days) + " " + timeRange(start: offering.startTime, minutes: offering.durationMinutes)
        }
        return datedWords(startDate: offering.startDate, endDate: offering.endDate ?? offering.startDate, timeZone: offering.timezone) + " · " + timeRange(start: offering.startTime, minutes: offering.durationMinutes)
    }

    static func campWords(days: [EventDaySlot]) -> String? {
        let ordered = days.sorted { $0.startsAt < $1.startsAt }
        guard let first = ordered.first else { return nil }
        let zone = TimeZone(identifier: first.timezone)
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = zone ?? .current
        let parts = ordered.map { dayDate($0.startsAt, calendar: calendar) }
        let weekday = shortDays[calendar.component(.weekday, from: first.startsAt) - 1]
        let head: String
        if parts.count == 1 {
            head = "\(weekday), \(parts[0])"
        } else if parts.count == 2 {
            head = "\(weekday), \(parts[0]) and \(parts[1])"
        } else {
            head = "\(weekday), " + parts.dropLast().joined(separator: ", ") + " and \(parts.last ?? "")"
        }
        return "\(head) · \(dayRange(first, calendar: calendar))"
    }

    static func fallbackCampWords(startDate: String?, endDate: String?, timeZone: String?) -> String? {
        guard let startDate, let endDate else { return MyPageSeries.dateRange(startDate, endDate) }
        return datedWords(startDate: startDate, endDate: endDate, timeZone: timeZone ?? "UTC")
    }

    private static func dayWords(_ days: [Int]) -> String {
        if days.count == 1, let day = fullDays[safe: days[0]] { return day + "s" }
        let shorts = days.compactMap { shortDays[safe: $0] }
        if shorts.count == 2 { return "\(shorts[0]) and \(shorts[1])" }
        if shorts.count > 2 { return shorts.dropLast().joined(separator: ", ") + " and \(shorts.last ?? "")" }
        return ""
    }

    private static func datedWords(startDate: String, endDate: String, timeZone: String) -> String {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: timeZone) ?? .current
        guard let start = ymd(startDate, calendar: calendar), let end = ymd(endDate, calendar: calendar) else { return "" }
        let weekday = shortDays[calendar.component(.weekday, from: start) - 1]
        let first = dayDate(start, calendar: calendar)
        if startDate == endDate { return "\(weekday), \(first)" }
        return "\(weekday), \(first) and \(dayDate(end, calendar: calendar))"
    }

    private static func dayDate(_ date: Date, calendar: Calendar) -> String {
        "\(months[calendar.component(.month, from: date) - 1]) \(calendar.component(.day, from: date))"
    }

    private static func dayRange(_ day: EventDaySlot, calendar: Calendar) -> String {
        "\(bareClock(day.startsAt, calendar: calendar))–\(clock(day.endsAt, calendar: calendar))"
    }

    private static func ymd(_ s: String, calendar: Calendar) -> Date? {
        let p = s.split(separator: "-").compactMap { Int($0) }
        guard p.count == 3 else { return nil }
        return calendar.date(from: DateComponents(year: p[0], month: p[1], day: p[2], hour: 12))
    }

    private static func timeRange(start: String, minutes: Int) -> String {
        let parts = start.split(separator: ":").compactMap { Int($0) }
        guard parts.count >= 2 else { return start }
        let end = parts[0] * 60 + parts[1] + minutes
        return "\(bare(parts[0], parts[1]))–\(clock(end / 60, end % 60))"
    }

    private static func bare(_ hour: Int, _ minute: Int) -> String {
        let twelve = hour % 12 == 0 ? 12 : hour % 12
        return minute == 0 ? "\(twelve)" : "\(twelve):\(String(format: "%02d", minute))"
    }

    private static func clock(_ hour: Int, _ minute: Int) -> String {
        let h = hour % 24
        let suffix = h < 12 ? "AM" : "PM"
        let twelve = h % 12 == 0 ? 12 : h % 12
        return minute == 0 ? "\(twelve) \(suffix)" : "\(twelve):\(String(format: "%02d", minute)) \(suffix)"
    }

    private static func bareClock(_ date: Date, calendar: Calendar) -> String {
        bare(calendar.component(.hour, from: date), calendar.component(.minute, from: date))
    }

    private static func clock(_ date: Date, calendar: Calendar) -> String {
        clock(calendar.component(.hour, from: date), calendar.component(.minute, from: date))
    }
}

private extension Array {
    subscript(safe index: Int) -> Element? { indices.contains(index) ? self[index] : nil }
}
