import SwiftUI
import VamoKit

struct CertificationsSection: View {
    let certifications: [Certification]
    let reload: @MainActor () async -> Void
    var collapsed = false
    @Environment(SessionStore.self) private var session
    @Environment(Toasts.self) private var toasts
    @Environment(\.openURL) private var openURL
    @State private var draft = Draft()
    @State private var saving = false
    @State private var adding = false

    private static func copy(_ key: String) -> String { Labels.shared.certificationCopy(key) }
    private static var names: [String] { Labels.shared.certificationNames }

    struct Draft: Equatable {
        private static var picklist: [String] { Labels.shared.certificationNames.filter { $0 != "Other" } }
        var id: String?
        var pick = Draft.picklist.first ?? "Other"
        var other = ""
        var level = ""
        var yearEarned = ""
        var hasExpiry = false
        var expiresOn = Calendar.current.date(byAdding: .year, value: 1, to: .now) ?? .now
        var proofUrl = ""

        init() {}

        init(_ c: Certification) {
            let known = Draft.picklist.contains(c.name)
            id = c.id
            pick = known ? c.name : "Other"
            other = known ? "" : c.name
            level = c.level ?? ""
            yearEarned = c.yearEarned.map { String($0) } ?? ""
            if let date = c.expiresOn.flatMap(dateFromCalendarString) { hasExpiry = true; expiresOn = date }
            proofUrl = c.proofUrl ?? ""
        }

        var name: String { pick == "Other" ? other.trimmingCharacters(in: .whitespaces) : pick }
        var year: Int? { Int(yearEarned.trimmingCharacters(in: .whitespaces)) }
    }

    var body: some View {
        Section {
            ForEach(certifications) { c in
                HStack(alignment: .top) {
                    VStack(alignment: .leading, spacing: 4) {
                        Text(c.label).fontWeight(.medium)
                        HStack(spacing: 8) {
                            if c.expired { StatusBadge(text: Self.copy("expired"), variant: "error") }
                            if let url = c.proofUrl.flatMap(URL.init(string:)) {
                                Button("Proof") { openURL(url) }.font(.caption)
                            }
                        }
                    }
                    Spacer()
                    Button("Edit") { draft = Draft(c); adding = true }.font(.subheadline)
                    Button("Remove") { Task { await remove(c) } }.font(.subheadline).disabled(saving)
                }
                .buttonStyle(.borderless)
                .accessibilityIdentifier("certification.\(c.name)")
            }
            if !collapsed || adding || draft.id != nil {
            Picker("Certification", selection: $draft.pick) {
                ForEach(Self.names, id: \.self) { Text($0).tag($0) }
            }
            .accessibilityIdentifier("certification.name")
            if draft.pick == "Other" {
                FormField("Name", text: $draft.other, prompt: Self.copy("otherPlaceholder"))
            }
            FormField("Level (optional)", text: $draft.level, prompt: "Elite, Professional, Level 2…")
            FormField("Year (optional)", text: $draft.yearEarned, prompt: "2019", keyboard: .numberPad, identifier: "certification.year")
            Toggle("Expires", isOn: $draft.hasExpiry)
                .toggleStyle(VamoToggleStyle())
            if draft.hasExpiry {
                FormDateTimeRow(label: "Expires (optional)", selection: $draft.expiresOn)
            }
            FormField("Link to proof (optional)", text: $draft.proofUrl, prompt: "https://", keyboard: .URL, capitalization: .none, autocorrect: false)
            HStack {
                if collapsed && !adding && draft.id == nil {
                    Button(MyPageEditCopy.addCredential) { adding = true }.buttonStyle(.plain)
                        .font(.subheadline.weight(.semibold))
                        .foregroundStyle(EP.green)
                        .accessibilityIdentifier("certification.add")
                } else {
                    Button(draft.id == nil ? "Add certification" : "Save changes", action: save).buttonStyle(.plain)
                        .disabled(saving || draft.name.isEmpty)
                        .accessibilityIdentifier("certification.save")
                }
                if draft.id != nil {
                    Spacer()
                    Button("Cancel") { draft = Draft(); adding = false }.buttonStyle(.borderless)
                } else if adding {
                    Spacer()
                    Button("Cancel") { draft = Draft(); adding = false }.buttonStyle(.borderless)
                }
            }
            }
        } header: { SageCopy {
            Text(Self.copy("sectionTitle"))
        } } footer: { SageCopy {
            Text("USPTA, PTR, USTA High Performance… Shown on your public page as self-reported. We’ll remind you 30 days before one expires.")
        } }
    }

    private func save() {
        saving = true
        Task {
            defer { saving = false }
            let level = draft.level.trimmingCharacters(in: .whitespaces)
            let proof = draft.proofUrl.trimmingCharacters(in: .whitespaces)
            let input = CertificationInput(id: draft.id, name: draft.name, level: level.isEmpty ? nil : level, yearEarned: draft.year,
                                           expiresOn: draft.hasExpiry ? calendarDate(draft.expiresOn) : nil, proofUrl: proof.isEmpty ? nil : proof)
            if await perform(session, toasts, { () async throws(APIError) in try await session.api.run(draft.id == nil ? .addCertification : .changeCertification, input) }) != nil {
                toasts.success("Certification saved")
                draft = Draft()
                adding = false
                await reload()
            }
        }
    }

    private func remove(_ c: Certification) async {
        saving = true
        defer { saving = false }
        if await perform(session, toasts, { () async throws(APIError) in try await session.api.run(.removeCertification, CertificationIdInput(certificationId: c.id)) }) != nil {
            if draft.id == c.id { draft = Draft() }
            await reload()
        }
    }
}

struct PublicCertificationsList: View {
    let certifications: [PublicCertification]
    @Environment(\.openURL) private var openURL

    var body: some View {
        VStack(alignment: .leading, spacing: 3) {
            HStack(spacing: 4) {
                Text(Labels.shared.certificationCopy("sectionTitle")).fontWeight(.semibold)
                Text("· \(Labels.shared.certificationCopy("selfReported"))").foregroundStyle(SagePaint.secondaryText)
            }
            .font(.subheadline)
            ForEach(certifications, id: \.self) { c in
                HStack(alignment: .firstTextBaseline, spacing: 8) {
                    Text(c.label).fixedSize(horizontal: false, vertical: true)
                    if let url = c.proofUrl.flatMap(URL.init(string:)) {
                        Button { openURL(url) } label: { Text("Proof").font(.caption).tapTarget(alignment: .center) }
                            .buttonStyle(.borderless)
                    }
                }
                .font(.subheadline)
            }
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("provider.certifications")
    }
}
