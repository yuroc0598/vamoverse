import SwiftUI
import VamoKit

struct PayoutsScreen: View {
    let returned: Bool
    @Environment(SessionStore.self) private var session
    @Environment(Toasts.self) private var toasts
    @State private var onboarding: HostedPage?
    @State private var connecting = false
    @State private var confirmingDisconnect = false
    @State private var disconnecting = false

    struct Data: Sendable {
        let settings: ProviderSettings
        let plan: PlanInfo
        let packages: [OwnPackage]
        let payout: PayoutStatus?
    }

    var body: some View {
        Loaded(load: load) { data, reload in
            Form {
                Section {
                    let connected = data.settings.chargesEnabled && data.settings.payoutsEnabled
                    LabeledContent("Status", value: connected ? "Connected" : "Not connected")
                    if connected, let last4 = data.payout?.bankLast4, !last4.isEmpty {
                        LabeledContent("Paid to", value: "Bank account ending \(last4)")
                            .accessibilityIdentifier("payouts.paidTo")
                    }
                    Text(connected ? "Card payments go to this account." : "Connect a bank account to take card payments.")
                        .font(.subheadline).foregroundStyle(SagePaint.secondaryText)
                    if connected {
                        Button("Change bank account") { Task { await connect() } }
                            .disabled(connecting)
                            .accessibilityIdentifier("payouts.changeBank")
                        Button("Disconnect payouts", role: .destructive) { confirmingDisconnect = true }
                            .disabled(disconnecting)
                            .accessibilityIdentifier("payouts.disconnect")
                    } else {
                        Button("Connect payouts") { Task { await connect() } }
                            .disabled(connecting)
                            .accessibilityIdentifier("payouts.connect")
                    }
                } header: { SageCopy {
                    Text("Payouts")
                } } footer: { SageCopy {
                    Text("Card payments go straight to your bank through Stripe. Players pay the card fee on top of your price.")
                } }
                if Features.proPlan {
                Section {
                    ForEach([("free", data.plan.plans.free), ("pro", data.plan.plans.pro)], id: \.0) { id, plan in
                        VStack(alignment: .leading, spacing: 4) {
                            HStack {
                                Text(plan.label).fontWeight(.semibold)
                                if data.plan.current == id { StatusBadge(text: "Current", variant: "success") }
                            }
                            Text(plan.summary).font(.subheadline).foregroundStyle(SagePaint.secondaryText)
                        }
                    }
                } header: { SageCopy {
                    Text("Plan")
                } }
                }
                PackagesSection(packages: data.packages, canSell: data.settings.chargesEnabled, reload: reload)
            }
            .refreshable { await reload() }
            .checkoutSession($onboarding) { _ in Task { _ = try? await session.api.run(.refreshPayouts, NoInput()); await reload() } }
            .overlay {
                if confirmingDisconnect {
                    EPConfirmCard(
                        title: "Disconnect card payouts?",
                        message: "Players can’t pay by card until you connect again.",
                        actionLabel: "Disconnect payouts",
                        cardId: "payouts.disconnect.card",
                        goId: "payouts.disconnect.go",
                        backId: "payouts.disconnect.back",
                        onAction: { Task { await disconnect(reload) } },
                        onBack: { confirmingDisconnect = false }
                    )
                }
            }
        }
        .navigationTitle(Features.proPlan ? "Card payments and plan" : "Card payments")
    }

    private func load() async throws(APIError) -> Data {
        if returned { _ = try? await session.api.run(.refreshPayouts, NoInput()) }
        let settings: ProviderSettings = try await session.api.run(.getCoachSettings, NoInput())
        let plan: PlanInfo = try await session.api.run(.getPlan, NoInput())
        let packages: [OwnPackage] = try await session.api.allPages(.listPackages, NoInput())
        let payout: PayoutStatus? = (settings.chargesEnabled && settings.payoutsEnabled) ? try? await session.api.run(.refreshPayouts, NoInput()) : nil
        return Data(settings: settings, plan: plan, packages: packages, payout: payout)
    }

    private func connect() async {
        connecting = true
        defer { connecting = false }
        if let link = await perform(session, toasts, { () async throws(APIError) in try await session.api.run(.connectPayouts, NoInput()) }) {
            onboarding = HostedPage(url: link.url)
        }
    }

    private func disconnect(_ reload: @MainActor () async -> Void) async {
        guard !disconnecting else { return }
        disconnecting = true
        defer { disconnecting = false }
        if await perform(session, toasts, { () async throws(APIError) in _ = try await session.api.run(.disconnectPayouts, NoInput()) }) != nil {
            confirmingDisconnect = false
            toasts.success("Card payouts are off.")
            await reload()
        }
    }
}

private struct PackagesSection: View {
    let packages: [OwnPackage]
    let canSell: Bool
    let reload: @MainActor () async -> Void
    @Environment(SessionStore.self) private var session
    @Environment(Toasts.self) private var toasts
    @State private var name = ""
    @State private var credits = 10
    @State private var price = ""
    @State private var validDays: Int? = 180
    @State private var length = ""
    @State private var saving = false
    @State private var fieldError: FieldError?

    private var durationMinutes: Int? {
        guard let minutes = Int(length), (15...480).contains(minutes) else { return nil }
        return minutes
    }

    var body: some View {
        Section {
            ForEach(packages) { p in
                HStack {
                    Text("\(p.name) · \(p.credits) lessons · \(VamoFormat.money(p.priceCents))\(p.validDays.map { " · \($0) days" } ?? "")\(p.durationMinutes.map { " · \($0) min each" } ?? "")")
                        .font(.subheadline).strikethrough(!p.active).foregroundStyle(p.active ? .primary : .secondary)
                    Spacer()
                    if let minutes = p.durationMinutes, p.kinds == ["private"] {
                        Button(p.active ? "Stop selling" : "Sell again") { Task { await toggle(p, durationMinutes: minutes) } }.buttonStyle(.borderless).font(.subheadline)
                    } else {
                        Text("Not for sale").font(.subheadline).foregroundStyle(SagePaint.secondaryText)
                    }
                }
            }
            if !canSell { Text("Set up card payments to sell packages.").font(.subheadline).foregroundStyle(SagePaint.secondaryText) }
            FormField("Name", text: $name, prompt: "10 private lessons")
            Stepper("Lessons: \(credits)", value: $credits, in: 1...100)
            LabeledContent("Price") { KeypadField(label: "Price", text: $price) }
            FieldErrorText(error: fieldError, field: "priceCents")
            FormField("Lesson length (minutes)", text: $length, prompt: "60", keyboard: .numberPad)
            FieldErrorText(error: fieldError, field: "durationMinutes")
            Picker("Expires", selection: $validDays) {
                Text("After 3 months").tag(Optional(90))
                Text("After 6 months").tag(Optional(180))
                Text("After 1 year").tag(Optional(365))
                Text("Never").tag(Int?.none)
            }
            Button("Add package", action: add).disabled(!canSell || saving || durationMinutes == nil || name.isEmpty)
        } header: { SageCopy {
            Text("Packages")
        } } footer: { SageCopy {
            Text("Sell prepaid packs for private lessons of one length.")
        } }
    }

    private func toggle(_ p: OwnPackage, durationMinutes: Int) async {
        let input = ChangePackageInput(packageId: p.id, active: !p.active)
        if await perform(session, toasts, { () async throws(APIError) in try await session.api.run(.changePackage, input) }) != nil {
            toasts.success("Package saved")
            await reload()
        }
    }

    private func add() {
        guard let durationMinutes else { return }
        let cents = Double(price.replacingOccurrences(of: "$", with: "").trimmingCharacters(in: .whitespaces)).map { Int(($0 * 100).rounded()) } ?? 0
        let input = PackageInput(name: name, credits: credits, priceCents: cents, validDays: validDays, durationMinutes: durationMinutes, kinds: ["private"])
        saving = true
        fieldError = nil
        Task {
            defer { saving = false }
            if await perform(session, toasts, onError: { fieldError = FieldError($0) }, { () async throws(APIError) in try await session.api.run(.addPackage, input) }) != nil {
                toasts.success("Package saved")
                name = ""; credits = 10; price = ""; validDays = 180; length = ""
                await reload()
            }
        }
    }
}
