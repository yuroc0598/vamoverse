import SwiftUI
import VamoKit

struct LessonsPacksHost: View {
    var hittingOnly = false
    @Environment(SessionStore.self) private var session
    @State private var packs: [OwnPackage]?
    @State private var failure: String?

    var body: some View {
        Section {
            if let packs {
                ForEach(packs) { pack in
                    NavigationLink(value: AppLink.packEditor(id: pack.id, hittingOnly: pack.kinds == ["hitting"])) { PackListRow(pack: pack) }
                        .epRow()
                        .accessibilityIdentifier("packs.row.\(pack.id)")
                }
                NavigationLink(value: AppLink.packEditor(id: nil, hittingOnly: hittingOnly)) {
                    HStack(spacing: 8) {
                        Image(systemName: "plus").accessibilityHidden(true)
                        Text(PackText.newPack)
                    }
                    .font(.body.weight(.medium))
                    .epText(.primary)
                    .frame(minHeight: 44, alignment: .leading)
                }
                .epRow()
                .accessibilityLabel(PackText.newPack)
                .accessibilityIdentifier("packs.new")
            } else if let failure {
                VStack(alignment: .leading, spacing: 8) {
                    Text(failure).font(.subheadline).epText(.primary)
                    Button("Try again") { Task { await load() } }.buttonStyle(EPButtonStyle(role: .secondary, fillsWidth: false))
                }
                .epRow()
                .accessibilityIdentifier("packs.error")
            } else {
                ProgressView().frame(maxWidth: .infinity).epRow().accessibilityLabel("Loading").accessibilityIdentifier("packs.loading")
            }
        } header: { SageCopy {
            Text(PackText.heading).font(.subheadline.weight(.bold)).textCase(.uppercase).foregroundStyle(SagePaint.secondaryText).padding(.leading, -9.5)
        }.frame(maxWidth: .infinity, alignment: .leading).background(EP.white) }
        .onAppear { Task { await load() } }
    }

    private func load() async {
        do throws(APIError) {
            packs = try await session.api.run(.listPackages, NoInput())
            failure = nil
        } catch {
            if Task.isCancelled { return }
            session.handle(error)
            if packs == nil { failure = error.message }
        }
    }
}

struct PackEditorRoute: View {
    let packId: String?
    let hittingOnly: Bool
    @Environment(SessionStore.self) private var session

    var body: some View {
        Loaded(load: { () async throws(APIError) in
            if packId == nil { return PackDraft.fresh(hittingOnly: hittingOnly) }
            let packs: [OwnPackage] = try await session.api.run(.listPackages, NoInput())
            guard let pack = packs.first(where: { $0.id == packId }) else {
                throw APIError(code: "not_found", message: "We couldn't find this pack.", status: 404)
            }
            return PackDraft(pack)
        }) { draft, _ in
            PackEditorScreen(draft, hittingOnly: hittingOnly)
        }
    }
}

private struct PackListRow: View {
    let pack: OwnPackage

    var body: some View {
        HStack(alignment: .center, spacing: 8) {
            VStack(alignment: .leading, spacing: 2) {
                Text(pack.name).font(.headline).epText(.primary)
                Text(PackText.summary(pack)).font(.caption).epText(.secondary)
                Text(VamoFormat.money(pack.priceCents)).font(.caption).epText(.secondary)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            if pack.active {
                Text(PackText.state(active: pack.active))
                    .font(.caption.weight(.semibold))
                    .foregroundStyle(EP.green)
                    .padding(.horizontal, 10)
                    .padding(.vertical, 4)
                    .background(Capsule().fill(EP.tintMint))
            } else {
                Text(PackText.state(active: pack.active)).font(.caption.weight(.semibold)).epText(.secondary)
            }
        }
        .frame(minHeight: 44)
        .accessibilityElement(children: .combine)
        .accessibilityValue(PackText.state(active: pack.active))
    }
}

private struct PackBox<Content: View>: View {
    @ViewBuilder let content: Content

    var body: some View {
        content
            .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
            .padding(.horizontal, 12)
            .background(EP.white, in: RoundedRectangle(cornerRadius: EmeraldPearl.Geometry.fieldRadius, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: EmeraldPearl.Geometry.fieldRadius, style: .continuous).strokeBorder(Color(ep: EmeraldPearl.fieldBorder), lineWidth: 1))
    }
}

struct PackEditorScreen: View {
    @Environment(SessionStore.self) private var session
    @Environment(Toasts.self) private var toasts
    @Environment(\.dismiss) private var dismiss
    @State private var draft: PackDraft
    @State private var queue = PackSaveQueue()
    @State private var notice: String?
    @State private var savedOnce = false
    @State private var lastSaved: PackSaveInput?
    @State private var fieldError: FieldError?
    @State private var saveTask: Task<Void, Never>?
    @State private var confirmingHide = false
    @State private var confirmingDelete = false
    let hittingOnly: Bool

    init(_ draft: PackDraft, hittingOnly: Bool = false) {
        _draft = State(initialValue: draft)
        self.hittingOnly = hittingOnly
    }

    private var exists: Bool { !draft.isNew || savedOnce }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 0) {
            Group {
                VStack(alignment: .leading, spacing: 4) {
                    Text("Name").font(.subheadline).epText(.primary)
                    PackBox {
                        KeypadField(label: "Name", placeholder: PackDraft.defaultName, text: $draft.name, alignment: .natural, keyboard: .default)
                            .accessibilityLabel("Name")
                    }
                }
                .accessibilityIdentifier("packs.name")
                EPHairline()
                VStack(alignment: .leading, spacing: 8) {
                    if !hittingOnly {
                        Text("Lesson type").font(.subheadline).epText(.primary)
                        HStack(spacing: 6) {
                            ForEach(PackKind.allCases, id: \.self) { kind in
                                FindPill(title: kind.label, selected: draft.kinds.contains(kind), wraps: true) { draft.toggle(kind) }
                                    .accessibilityIdentifier("packs.kind.\(kind.label)")
                            }
                        }
                        .accessibilityElement(children: .contain)
                        .accessibilityLabel("Lesson type")
                        EPHairline()
                    }
                }
                if PackKinds.needsDuration(draft.kinds) {
                    VStack(alignment: .leading, spacing: 8) {
                        Text("Length").font(.subheadline).epText(.primary)
                        EPSegmented(selection: $draft.lengthMinutes, options: draft.lengthOptions.map { ($0, "\($0) min") }, label: "Length", identifier: "packs.length",
                                    optionIdentifier: { "packs.length.\($0)" })
                    }
                    EPHairline()
                }
                HStack {
                    Text(draft.countLabel).font(.subheadline).epText(.primary)
                    Spacer()
                    HStack(spacing: 4) {
                        Button { draft.setLessons(draft.lessons - 1) } label: {
                            Image(systemName: "minus").font(.footnote.weight(.medium)).epText(.accent)
                                .frame(width: 44, height: 44).contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                        .disabled(draft.lessons <= 1)
                        .accessibilityLabel("Fewer lessons")
                        Text("\(draft.lessons)").font(.body).epText(.primary).frame(minWidth: 28)
                            .accessibilityLabel("\(draft.lessons) lessons")
                        Button { draft.setLessons(draft.lessons + 1) } label: {
                            Image(systemName: "plus").font(.footnote.weight(.medium)).epText(.accent)
                                .frame(width: 44, height: 44).contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                        .disabled(draft.lessons >= PackDraft.maxLessons)
                        .accessibilityLabel("More lessons")
                    }
                    .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).strokeBorder(EP.hairline, lineWidth: 1))
                }
                    .accessibilityIdentifier("packs.lessons")
                EPHairline()
                VStack(alignment: .leading, spacing: 4) {
                    Text(draft.priceLabel).font(.subheadline).epText(.primary)
                    PackBox {
                        KeypadField(label: "Price", text: $draft.priceText, alignment: .natural)
                            .accessibilityLabel("Price")
                    }
                    .accessibilityIdentifier("packs.price")
                    Text(draft.perLessonHint).font(.footnote).epText(.secondary).accessibilityIdentifier("packs.perLesson")
                    if let preview = MoneyParse.cents(draft.priceText) {
                        Text(MoneyParse.savedLine(preview)).font(.footnote).epText(.secondary).accessibilityIdentifier("packs.savedAs")
                    }
                    FieldErrorText(error: fieldError, field: "priceCents")
                }
                EPHairline()
                VStack(alignment: .leading, spacing: 8) {
                    Text("Valid for").font(.subheadline).epText(.primary)
                    EPSegmented(selection: $draft.validDays, options: draft.validityOptions.map { ($0.days, $0.label) }, label: "Valid for", identifier: "packs.valid",
                                optionIdentifier: { "packs.valid.\($0.map(String.init) ?? "none")" })
                }
                EPHairline()
                HStack {
                    Text(PackText.showOnProfile).font(.subheadline).epText(.primary)
                    Spacer(minLength: 8)
                    Toggle(PackText.showOnProfile, isOn: $draft.active)
                        .labelsHidden()
                        .toggleStyle(EPToggleStyle(showLabel: false))
                        .accessibilityIdentifier("packs.visibility")
                }
                EPHairline()
                Text(PackText.status(isNew: draft.isNew, savedOnce: savedOnce, notice: notice))
                    .font(.footnote)
                    .epText(.secondary)
                    .accessibilityAddTraits(.updatesFrequently)
                    .accessibilityIdentifier("packs.status")
            }
            if exists && draft.active {
                Group {
                    Button(role: .destructive) { confirmingHide = true } label: {
                        Text(PackText.hideAction).frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
                    }
                    .accessibilityIdentifier("packs.hide")
                }
            }
            if exists {
                Group {
                    Button(role: .destructive) { confirmingDelete = true } label: {
                        Text(PackText.deleteAction).frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
                    }
                    .accessibilityIdentifier("packs.delete")
                }
            }
        }
        .padding(.leading, 17)
        .padding(.trailing, 17)
        .padding(.top, 8)
        .scrollDismissesKeyboard(.interactively)
        .dismissKeyboardOnTapOutside()
        }
        .epNavigationBar()
        .tint(EP.ink)
        .navigationTitle(draft.isNew && !savedOnce ? PackText.newPack : "Edit pack")
        .navigationBarTitleDisplayMode(.inline)
        .alert(PackText.hideTitle, isPresented: $confirmingHide) {
            Button(PackText.cancel, role: .cancel) {}
            Button(PackText.hideConfirm, role: .destructive) { Task { await hide() } }
        } message: { Text(PackText.hideBody) }
        .alert(PackText.deleteTitle, isPresented: $confirmingDelete) {
            Button(PackText.cancel, role: .cancel) {}
            Button(PackText.deleteConfirm, role: .destructive) { Task { await remove() } }
        } message: { Text(PackText.deleteBody) }
        .onChange(of: draft) { _, _ in scheduleSave() }
        .onDisappear {
            saveTask?.cancel()
            if savedOnce { session.dataChanged() }
        }
    }

    private func scheduleSave() {
        saveTask?.cancel()
        notice = nil
        guard draft.problem == nil else {
            if exists || draft.problem != .price { notice = draft.problem?.message }
            return
        }
        saveTask = Task {
            try? await Task.sleep(for: .milliseconds(400))
            if Task.isCancelled { return }
            await flush()
        }
    }

    @discardableResult
    private func flush() async -> Bool {
        guard queue.requested() else { return false }
        var again = true
        var ok = true
        while again {
            if let input = draft.input() {
                if input != lastSaved {
                    let saved: OwnPackage?
                    if draft.isNew && !savedOnce {
                        saved = await perform(session, toasts, onError: { error in
                            fieldError = FieldError(error)
                            notice = error.plainMessage
                        }, refresh: false, { () async throws(APIError) in try await session.api.run(.addPackage, PackCreateInput(input)) })
                    } else {
                        saved = await perform(session, toasts, onError: { error in
                            fieldError = FieldError(error)
                            notice = error.plainMessage
                        }, refresh: false, { () async throws(APIError) in try await session.api.run(.changePackage, PackChangeInput(input)) })
                    }
                    if let saved {
                        savedOnce = true
                        draft.id = saved.id
                        lastSaved = PackSaveInput(id: saved.id, name: input.name, credits: input.credits, priceCents: input.priceCents, validDays: input.validDays, durationMinutes: input.durationMinutes, kinds: input.kinds, active: input.active)
                        fieldError = nil
                        notice = PackText.saved
                    } else {
                        ok = false
                    }
                }
            } else {
                notice = draft.problem?.message
                ok = false
            }
            again = queue.finished()
        }
        return ok
    }

    private func hide() async {
        saveTask?.cancel()
        draft = draft.hidden()
        if await flush() {
            toasts.success(PackText.hiddenToast)
            dismiss()
        }
    }

    private func remove() async {
        saveTask?.cancel()
        guard !draft.id.isEmpty else { return }
        if await perform(session, toasts, refresh: false, { () async throws(APIError) in try await session.api.run(.removePackage, PackageIdInput(packageId: draft.id)) }) != nil {
            toasts.success(PackText.deletedToast)
            dismiss()
        }
    }
}

struct ProviderPacksSection: View {
    let packs: [CreditPackage]
    let provider: PublicSchedule.Provider
    var invite: String? = nil
    var onPurchased: @MainActor () async -> Void = {}
    @Environment(SessionStore.self) private var session
    @Environment(Toasts.self) private var toasts
    @Environment(\.visitorSignUp) private var visitorSignUp
    @State private var checkout: HostedPage?
    @State private var paySheet: PaySheetSource?
    @State private var busy = false

    private var isSelf: Bool { session.account?.providerId == provider.id }

    var body: some View {
        if provider.acceptsPayments && !packs.isEmpty {
            Section {
                ForEach(packs) { pack in row(pack) }
            } header: { SageCopy {
                Text(PackText.heading).font(.subheadline.weight(.bold)).textCase(.uppercase).foregroundStyle(SagePaint.secondaryText).padding(.leading, -9.5)
                    .background { Color.clear.checkoutSession($checkout) { _ in Task { await onPurchased() } } }
            } }
            .sheet(item: $paySheet) { source in
                PackPaySheet(source: source, paid: { await onPurchased() }) { url in
                    checkout = HostedPage(url: url)
                }
            }
        }
    }

    private func row(_ pack: CreditPackage) -> some View {
        HStack(alignment: .center, spacing: 8) {
            VStack(alignment: .leading, spacing: 2) {
                Text(pack.name).font(.headline).epText(.primary)
                Text(PackText.publicTerms(pack)).font(.caption).epText(.secondary)
                Text(VamoFormat.money(pack.priceCents)).font(.caption).epText(.secondary)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            if !isSelf {
                Button("Buy") { buy(pack) }
                    .buttonStyle(EPButtonStyle(role: .secondary, fillsWidth: false))
                    .disabled(busy)
                    .accessibilityLabel("Buy \(pack.name)")
                    .accessibilityIdentifier("packs.buy.\(pack.id)")
            }
        }
        .frame(minHeight: 44)
        .accessibilityIdentifier("packs.public.\(pack.id)")
    }

    private func buy(_ pack: CreditPackage) {
        if session.account == nil, let visitorSignUp {
            visitorSignUp.start(Resume(link: .provider(slug: provider.slug, invite: invite)))
            return
        }
        let trimmed = provider.displayName.trimmingCharacters(in: .whitespacesAndNewlines)
        let first = trimmed.split(separator: " ").first.map(String.init) ?? trimmed
        paySheet = .pack(pack: pack, coachFirst: first, zone: nil)
    }
}
