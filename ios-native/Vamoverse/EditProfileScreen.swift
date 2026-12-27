import SwiftUI
import VamoKit

struct EditProfileBackHeader: View {
    let title: String
    let back: () -> Void

    var body: some View {
        HStack {
            Button(action: back) {
                Image(systemName: "chevron.left")
                    .font(.system(size: 17, weight: .semibold))
                    .foregroundStyle(EP.ink)
                    .frame(width: 44, height: 44)
                    .accessibilityHidden(true)
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Back")
            .accessibilityIdentifier("epBack")
            Spacer()
            Text(title)
                .font(.system(size: 17, weight: .semibold))
                .foregroundStyle(EP.ink)
                .accessibilityAddTraits(.isHeader)
                .accessibilityIdentifier("epTitle")
            Spacer()
            Color.clear.frame(width: 44, height: 44).accessibilityHidden(true)
        }
        .frame(maxWidth: .infinity, minHeight: 52)
        .background(Color(.systemBackground))
    }
}

struct EditProfileScreen: View {
    let account: Account
    @Environment(SessionStore.self) private var session
    @Environment(Navigator.self) private var navigator

    struct Data: Sendable {
        let details: AccountDetails
        let juniors: [Player]
        let ownPlayer: Player?
        let settings: ProviderSettings?
        let offerings: [Offering]
        let packs: [OwnPackage]
        let courts: [Court]
        let certifications: [Certification]
        let camps: [EventCard]
        let hiddenEventIds: [String]
        let hiddenOfferingIds: [String]
        let visibility: ProfileVisibility?
    }

    var body: some View {
        VStack(spacing: 0) {
            EditProfileBackHeader(title: "Edit profile", back: { navigator.pop() })
            Loaded(load: { () async throws(APIError) in
                let family: [Player] = try await session.api.allPages(.listPlayers, NoInput())
                let details = try await session.api.run(.getAccount, NoInput())
                let isProvider = session.account?.isProvider ?? false
                let settings: ProviderSettings? = try await (isProvider ? session.api.run(.getCoachSettings, NoInput()) : nil)
                let offerings: [Offering] = try await (isProvider ? session.api.allPages(.listWeeklySeries, NoInput()) : [])
                let packs: [OwnPackage] = try await (isProvider ? session.api.allPages(.listPackages, NoInput()) : [])
                let courts: [Court] = try await (isProvider ? session.api.allPages(.listCourts, NoInput()) : [])
                let certifications: [Certification] = try await (isProvider ? session.api.allPages(.listCertifications, NoInput()) : [])
                var camps: [EventCard] = []
                var hiddenEventIds: [String] = []
                var hiddenOfferingIds: [String] = []
                if isProvider, let slug = settings?.slug {
                    let schedule = try await session.api.run(.getCoachSchedule, SlugInput(slug: slug))
                    camps = (schedule.events ?? []).filter { $0.kind == "camp" }
                    let page: MyPageState? = try? await session.api.run(.getCoachPage, NoInput())
                    hiddenEventIds = page?.hiddenEventIds ?? []
                    hiddenOfferingIds = page?.hiddenOfferingIds ?? []
                }
                let visibility: ProfileVisibility? = try? await session.api.run(.getProfileVisibility, NoInput())
                return Data(details: details, juniors: family.filter(\.isJunior), ownPlayer: family.first { $0.id == account.playerId },
                            settings: settings, offerings: offerings, packs: packs, courts: courts,
                            certifications: certifications, camps: camps, hiddenEventIds: hiddenEventIds,
                            hiddenOfferingIds: hiddenOfferingIds, visibility: visibility)
            }, reloadsOnDataChange: false) { data, reload in
                EditProfileForm(account: account, data: data, reload: reload)
            }
        }
        .toolbar(.hidden, for: .navigationBar)
    }
}

private struct EditProfileForm: View {
    let account: Account
    let data: EditProfileScreen.Data
    let reload: @MainActor () async -> Void
    @Environment(SessionStore.self) private var session
    @Environment(Navigator.self) private var navigator
    @Environment(Toasts.self) private var toasts
    @State private var visibility: ProfileVisibility?
    @State private var saving: Set<String> = []
    @State private var nameShown = false
    @State private var usernameShown = false
    @State private var aboutShown = false
    @State private var cityShown = false
    @State private var ratingShown = false
    @State private var mobile: ChangeMobileModel?
    @State private var mobileShown = false
    @State private var emailShown = false

    private var details: AccountDetails { data.details }
    private var isProvider: Bool { account.isProvider }

    var body: some View {
        ScrollView {
            VStack(spacing: 0) {
                HStack { Spacer(); PhotoButton(playerId: nil, name: details.displayName, photoUrl: details.photoUrl, size: 96, badge: true, badgeLight: true, saved: reload); Spacer() }
                    .padding(.top, 12)
                    .padding(.bottom, 16)
                EditProfileCard {
                    EditProfileLeafRow(title: "Name", value: details.displayName, identifier: "editProfile.name") { nameShown = true }
                    EPCardDivider()
                    EditProfileLeafRow(title: "Username", value: "@\(details.username)", identifier: "editProfile.username") { usernameShown = true }
                }
                .padding(.horizontal, 16)
                Text("Everyone can see your profile. Turn off what you don’t want to show.")
                    .font(.system(size: 15)).foregroundStyle(Color(hex: 0x1D2124))
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(.horizontal, 18)
                    .padding(.vertical, 10)
                    .accessibilityIdentifier("editProfile.switchNote")
                EditProfileCard {
                    switchRows
                }
                .padding(.horizontal, 16)
                if isProvider {
                    EditProfileCard {
                        coachSwitchRows
                    }
                    .padding(.horizontal, 16)
                    .padding(.top, 12)
                }
                switchNotes
                EditProfileCard {
                    EditProfileLeafRow(title: "Mobile", value: details.phoneText ?? details.phone ?? "Add", identifier: "editProfile.mobile") { openMobile() }
                    EPCardDivider()
                    EditProfileLeafRow(title: "Email", value: (details.email ?? "").isEmpty ? "Add" : (details.email ?? ""), identifier: "editProfile.email") { emailShown = true }
                }
                .padding(.horizontal, 16)
                .padding(.top, 12)
                Text("Only you see your mobile number and email.")
                    .font(.footnote).foregroundStyle(SagePaint.secondaryText)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(.horizontal, 18)
                    .padding(.vertical, 10)
                    .accessibilityIdentifier("editProfile.privateNote")
            }
            .padding(.bottom, 24)
        }
        .background(Color(hex: 0xF5F6F6).ignoresSafeArea())
        .refreshable { await reload() }
        .onAppear { if visibility == nil { visibility = data.visibility } }
        .navigationDestination(isPresented: $nameShown) {
            EditProfileTextLeaf(title: "Name", initial: details.displayName, identifier: "editProfile.name", footer: autosaveLine, check: EditProfileChecks.name, reload: reload, close: { nameShown = false })
        }
        .navigationDestination(isPresented: $usernameShown) {
            EditProfileTextLeaf(title: "Username", initial: details.username, identifier: "editProfile.username", footer: autosaveLine, check: EditProfileChecks.username, reload: reload, close: { usernameShown = false })
        }
        .navigationDestination(isPresented: $aboutShown) {
            AboutMeScreen(initial: details.aboutMe, reload: reload, close: { aboutShown = false })
        }
        .navigationDestination(isPresented: $cityShown) {
            EditProfileTextLeaf(title: "City", initial: details.city ?? "", identifier: "editProfile.city", footer: autosaveLine, check: EditProfileChecks.city, reload: reload, close: { cityShown = false })
        }
        .navigationDestination(isPresented: $ratingShown) {
            if let me = data.ownPlayer { RatingScreen(player: me, reload: reload, close: { ratingShown = false }) }
        }
        .navigationDestination(isPresented: Binding(get: { mobileShown }, set: { shown in if !shown { closeMobile() } })) {
            if let mobile { ChangeMobileEntryScreen(model: mobile, complete: { finishMobile() }, leaveToProfile: { finishMobile() }) }
        }
        .navigationDestination(isPresented: $emailShown) {
            EditProfileTextLeaf(title: "Email", initial: details.email ?? "", identifier: "editProfile.email", footer: emailFooter, check: EditProfileChecks.email(notifyEmail: details.notifyEmail), reload: reload, close: { emailShown = false })
        }
    }

    private var autosaveLine: String { "Changes save automatically." }

    private var emailFooter: String { "Removing it also turns off email updates. Changes save automatically." }

    @ViewBuilder private var switchRows: some View {
        EditProfileSwitchRow(title: "About me", value: AboutMe.shown(details.aboutMe), key: .aboutMe, visible: shown(.aboutMe), saving: saving.contains("aboutMe"), identifier: "editProfile.aboutMe", open: { aboutShown = true }, flip: flip(_:))
        EPCardDivider()
        EditProfileSwitchRow(title: "City", value: details.city, key: .city, visible: shown(.city), saving: saving.contains("city"), identifier: "editProfile.city", open: { cityShown = true }, flip: flip(_:))
        EPCardDivider()
        if data.ownPlayer != nil {
            EditProfileSwitchRow(title: "Rating", value: data.ownPlayer.map { RatingScreen.display($0).text }.flatMap { $0.isEmpty ? nil : $0 }, key: .rating, visible: shown(.rating), saving: saving.contains("rating"), identifier: "editProfile.rating", open: { ratingShown = true }, flip: flip(_:))
            EPCardDivider()
        }
        EditProfileSwitchRow(title: "Family", value: familyValue, key: .family, visible: shown(.family), saving: saving.contains("family"), identifier: "editProfile.family", open: { navigatorOpenFamily() }, flip: flip(_:))
        EPCardDivider()
        EditProfileSwitchOnlyRow(title: "Following and followers", visible: shown(.followCounts), saving: saving.contains("followCounts"), identifier: "editProfile.followCounts", flip: { flip(.followCounts) })
    }

    @ViewBuilder private var coachSwitchRows: some View {
        EditProfileSwitchRow(title: pricesTitle, value: pricesValue, key: .prices, visible: shown(.prices), saving: saving.contains("prices"), identifier: "editProfile.prices", open: { navigatorOpenPrices() }, flip: flip(_:))
        if data.settings?.offersHitting == true {
            EPCardDivider()
            EditProfileSwitchRow(title: "Paid hitting", value: hittingValue, key: .prices, visible: shown(.prices), saving: saving.contains("prices"), identifier: "editProfile.hitting", open: { navigator.open(.business(welcome: false, offering: "hitter", step: "offer", edit: true), isProvider: isProvider) }, flip: flip(_:))
        }
        EPCardDivider()
        EditProfileSwitchRow(title: "Home courts", value: courtsValue, key: .homeCourts, visible: shown(.homeCourts), saving: saving.contains("homeCourts"), identifier: "editProfile.homeCourts", open: { navigatorOpenCourts() }, flip: flip(_:))
        EPCardDivider()
        EditProfileSwitchRow(title: "Credentials", value: credentialsValue, key: .credentials, visible: shown(.credentials), saving: saving.contains("credentials"), identifier: "editProfile.credentials", open: { navigatorOpenCredentials() }, flip: flip(_:))
        if data.settings?.offersCoaching == true {
            EPCardDivider()
            EditProfileSwitchRow(title: "Open classes", value: openClassesValue, key: .openClasses, visible: shown(.openClasses), saving: saving.contains("openClasses"), identifier: "editProfile.openClasses", open: { navigatorOpenClasses() }, flip: flip(_:))
        }
    }

    @ViewBuilder private var switchNotes: some View {
        let notes = switchFootnotes
        if !notes.isEmpty {
            VStack(alignment: .leading, spacing: 4) {
                ForEach(Array(notes.enumerated()), id: \.offset) { _, note in
                    Text(note).font(.footnote).foregroundStyle(SagePaint.secondaryText)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.horizontal, 18)
            .padding(.vertical, 8)
            .accessibilityIdentifier("editProfile.switchFootnotes")
        }
    }

    private var switchFootnotes: [String] {
        var out: [String] = []
        if !shown(.city) { out.append("Without a city you aren’t listed under players nearby. People still find you by name.") }
        if !shown(.rating) { out.append("Your coaches still see your rating.") }
        if isProvider, !shown(.prices) { out.append("In Find and when they book, people still see the price and the place.") }
        return out
    }

    private func shown(_ key: ProfileVisibilityKey) -> Bool {
        guard let visibility else { return key.defaultVisible }
        return visibility.isOn(key)
    }

    private var familyValue: String? {
        data.juniors.isEmpty ? nil : (data.juniors.count == 1 ? "1 child" : "\(data.juniors.count) children")
    }

    private var pricesTitle: String {
        data.settings?.offersCoaching == true ? "Lessons and prices" : "Hitting and prices"
    }

    private var pricesValue: String? {
        let prices = data.offerings.filter { $0.kind == "private" || $0.kind == "group" || $0.kind == "hitting" }
        let privatePrice = prices.first { $0.kind == "private" }.map { VamoFormat.money($0.priceCents) }
        let groupPrice = prices.first { $0.kind == "group" }.map { VamoFormat.money($0.priceCents) }
        let hittingPrice = prices.first { $0.kind == "hitting" }.map { VamoFormat.money($0.priceCents) }
        let parts = [privatePrice, groupPrice, hittingPrice].compactMap { $0 }
        return parts.isEmpty ? nil : parts.joined(separator: " · ")
    }

    private var hittingValue: String? {
        data.offerings.first { $0.kind == "hitting" }.map { VamoFormat.money($0.priceCents) }
    }

    private var courtsValue: String? {
        data.courts.isEmpty ? nil : (data.courts.count == 1 ? "1 court" : "\(data.courts.count) courts")
    }

    private var credentialsValue: String? {
        let names = data.certifications.compactMap { cert -> String? in
            guard !cert.name.isEmpty else { return nil }
            if let level = cert.level, !level.isEmpty { return "\(cert.name) \(level)" }
            return cert.name
        }
        return names.isEmpty ? nil : names.joined(separator: ", ")
    }

    private var openClassesValue: String? {
        let classes = data.offerings.filter { $0.kind == "group" }
        let total = classes.count + data.camps.count
        guard total > 0 else { return nil }
        let off = classes.filter { data.hiddenOfferingIds.contains($0.id) }.count
            + data.camps.filter { data.hiddenEventIds.contains($0.id) }.count
        let on = total - off
        if on == total { return total == 1 ? "1 class" : "All \(total)" }
        return "\(on) of \(total)"
    }

    private func flip(_ key: ProfileVisibilityKey) {
        let next = !shown(key)
        saving.insert(key.rawValue)
        Task {
            let patch = ProfileVisibilityPatch([key: next])
            do throws(APIError) {
                visibility = try await session.api.run(.updateProfileVisibility, patch)
                session.dataChanged()
            } catch {
                session.handle(error)
                toasts.error(error)
            }
            saving.remove(key.rawValue)
        }
    }

    @MainActor private func navigatorOpenFamily() { navigator.open(.family(welcome: false), isProvider: isProvider) }
    @MainActor private func navigatorOpenPrices() { navigator.open(.coachPrices, isProvider: isProvider) }
    @MainActor private func navigatorOpenCourts() { navigator.open(.coachingCourts, isProvider: isProvider) }
    @MainActor private func navigatorOpenCredentials() { navigator.open(.coachCredentials, isProvider: isProvider) }
    @MainActor private func navigatorOpenClasses() { navigator.open(.coachOpenClasses, isProvider: isProvider) }

    private func openMobile() {
        guard let phone = details.phone, !phone.isEmpty else { return }
        let viewer = meScope(session)
        let userId = account.userId
        let store = session
        mobile = ChangeMobileModel(api: session.api, currentPhone: phone, currentUserId: userId, currentText: details.phoneText ?? phone, hasPassword: account.hasPassword ?? true,
                                   sameViewer: { [weak store] in store.flatMap { meScope($0) } == viewer })
        mobileShown = true
    }

    private func closeMobile() {
        mobileShown = false
        mobile?.engine.depart()
        mobile = nil
    }

    private func finishMobile() {
        closeMobile()
        Task {
            await session.reload()
            await reload()
        }
    }
}

private struct EditProfileLeafRow: View {
    let title: String
    let value: String
    let identifier: String
    let open: () -> Void

    var body: some View {
        Button(action: open) {
            HStack(spacing: 8) {
                Text(title).font(.system(size: 17)).foregroundStyle(EP.ink)
                Spacer(minLength: 8)
                Text(value).font(.system(size: 15)).foregroundStyle(SagePaint.secondaryText).lineLimit(1)
                Image(systemName: "chevron.right").font(.footnote.weight(.semibold)).foregroundStyle(SagePaint.secondaryText).accessibilityHidden(true)
            }
            .frame(minHeight: 52)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier(identifier)
    }
}

private struct EditProfileSwitchRow: View {
    let title: String
    let value: String?
    let key: ProfileVisibilityKey
    let visible: Bool
    let saving: Bool
    let identifier: String
    let open: () -> Void
    let flip: (ProfileVisibilityKey) -> Void

    var body: some View {
        HStack(spacing: 8) {
            Button(action: open) {
                HStack(spacing: 8) {
                    Text(title).font(.system(size: 17)).foregroundStyle(EP.ink)
                    Spacer(minLength: 8)
                    Text(value ?? "Add").font(.system(size: 15)).foregroundStyle(SagePaint.secondaryText).lineLimit(1)
                    Image(systemName: "chevron.right").font(.footnote.weight(.semibold)).foregroundStyle(SagePaint.secondaryText).accessibilityHidden(true)
                }
                .frame(minHeight: 52)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityIdentifier(identifier)
            if value != nil {
                Rectangle().fill(EP.hairline).frame(width: 1, height: 32).accessibilityHidden(true)
                SwitchButton(on: visible, action: { flip(key) }, label: "\(title) visible")
                    .disabled(saving)
                    .accessibilityIdentifier(identifier + ".switch")
            }
        }
    }
}

private struct EditProfileSwitchOnlyRow: View {
    let title: String
    let visible: Bool
    let saving: Bool
    let identifier: String
    let flip: () -> Void

    var body: some View {
        HStack(spacing: 8) {
            Text(title).font(.system(size: 17)).foregroundStyle(EP.ink)
            Spacer(minLength: 8)
            SwitchButton(on: visible, action: flip, label: title)
                .disabled(saving)
                .accessibilityIdentifier(identifier + ".switch")
        }
        .frame(minHeight: 52)
        .accessibilityIdentifier(identifier)
    }
}

private enum EditProfileChecks {
    static func name(_ draft: String, saved: String) -> (AccountPatchInput?, String?) {
        switch AccountFields.name(draft, saved: saved) {
        case .unchanged: return (nil, nil)
        case .invalid(let message): return (nil, message)
        case .save(let value): return (AccountPatchInput(displayName: value), nil)
        }
    }

    static func username(_ draft: String, saved: String) -> (AccountPatchInput?, String?) {
        switch AccountFields.username(draft, saved: saved) {
        case .unchanged: return (nil, nil)
        case .invalid(let message): return (nil, message)
        case .save(let value): return (AccountPatchInput(username: value), nil)
        }
    }

    static func city(_ draft: String, saved: String) -> (AccountPatchInput?, String?) {
        switch AccountFields.city(draft, saved: saved.isEmpty ? nil : saved) {
        case .unchanged: return (nil, nil)
        case .invalid(let message): return (nil, message)
        case .save(let change): return (AccountPatchInput(city: change), nil)
        }
    }

    static func email(notifyEmail: Bool) -> (String, String) -> (AccountPatchInput?, String?) {
        { draft, saved in
            switch AccountFields.email(draft, saved: saved.isEmpty ? nil : saved) {
            case .unchanged: return (nil, nil)
            case .invalid(let message): return (nil, message)
            case .save(let change):
                if change == .clear { return (AccountFields.emailClearPatch(notifyEmail: notifyEmail), nil) }
                return (AccountPatchInput(email: change), nil)
            }
        }
    }
}

private struct EditProfileTextLeaf: View {
    let title: String
    let initial: String
    let identifier: String
    let footer: String
    let check: (String, String) -> (AccountPatchInput?, String?)
    let reload: @MainActor () async -> Void
    let close: (@MainActor () -> Void)?
    @Environment(SessionStore.self) private var session
    @Environment(Toasts.self) private var toasts
    @Environment(Navigator.self) private var navigator
    @State private var draft: String
    @State private var saved: String
    @State private var line: SaveLine = .idle
    @State private var focused = false

    init(title: String, initial: String, identifier: String, footer: String, check: @escaping (String, String) -> (AccountPatchInput?, String?), reload: @escaping @MainActor () async -> Void, close: (@MainActor () -> Void)? = nil) {
        self.title = title
        self.initial = initial
        self.identifier = identifier
        self.footer = footer
        self.check = check
        self.reload = reload
        self.close = close
        _draft = State(initialValue: initial)
        _saved = State(initialValue: initial)
    }

    var body: some View {
        VStack(spacing: 0) {
            EditProfileBackHeader(title: title, back: { if let close { close() } else { navigator.pop() } })
            List {
                VStack(alignment: .leading, spacing: 8) {
                    EPFieldBox(focused: focused) {
                        KeypadField(label: title, text: $draft, alignment: .natural, keyboard: keyboard, contentType: contentType,
                                    capitalization: capitalization, autocorrect: autocorrect, identifier: identifier + ".field",
                                    onEnd: { commit() }, isFocused: $focused)
                            .frame(minHeight: 44)
                    }
                    ProfileSaveLineTight(line: line, identifier: identifier)
                    Text(footer).font(.footnote).foregroundStyle(SagePaint.secondaryText)
                        .accessibilityIdentifier(identifier + ".autosave")
                }
                .padding(.top, 24)
                .padding(.bottom, 12)
                .epRow()
                .listRowSeparator(.hidden)
            }
        }
        .toolbar(.hidden, for: .navigationBar)
        .onDisappear { commit() }
    }

    private var keyboard: UIKeyboardType {
        switch title {
        case "Username": .asciiCapable
        case "Email": .emailAddress
        default: .default
        }
    }

    private var contentType: UITextContentType? {
        switch title {
        case "Name": .name
        case "City": .addressCity
        case "Email": .emailAddress
        default: nil
        }
    }

    private var capitalization: UITextAutocapitalizationType {
        switch title {
        case "Name", "City": .words
        default: .none
        }
    }

    private var autocorrect: Bool {
        title == "Name" || title == "City"
    }

    private func commit() {
        let (patch, invalid) = check(draft, saved)
        if let invalid {
            line = .failed(invalid)
            return
        }
        guard let patch else {
            if case .failed = line { line = .idle }
            return
        }
        line = .saving
        Task {
            do throws(APIError) {
                _ = try await session.api.run(.updateAccount, patch)
                saved = AccountFields.normalizedName(draft)
                if title == "Username" { saved = AccountFields.normalizedUsername(draft) }
                if title == "City" { saved = AccountFields.normalizedCity(draft) }
                if title == "Email" { saved = AccountFields.normalizedEmail(draft) }
                line = .saved
                session.dataChanged()
                await session.refreshAccount()
                await reload()
            } catch {
                if error.isSuperseded {
                    line = .idle
                } else {
                    draft = saved
                    line = .failed(error.plainMessage)
                    session.handle(error)
                }
            }
        }
    }
}

private struct ProfileSaveLineTight: View {
    let line: SaveLine
    let identifier: String

    var body: some View {
        switch line {
        case .idle:
            EmptyView()
        case .saving:
            Text("Saving…").font(.caption).foregroundStyle(SagePaint.secondaryText).accessibilityIdentifier(identifier + ".saving")
        case .saved:
            Text("Saved").font(.caption).foregroundStyle(SagePaint.secondaryText).accessibilityIdentifier(identifier + ".saved")
        case .unconfirmed(let message):
            Text(message).font(.caption).foregroundStyle(SagePaint.attention).accessibilityIdentifier(identifier + ".unconfirmed")
        case .failed(let message):
            Text(message).font(.caption).foregroundStyle(SagePaint.error).accessibilityIdentifier(identifier + ".error")
        }
    }
}

private struct EditProfileCard<Content: View>: View {
    @ViewBuilder let content: Content

    var body: some View {
        let shape = RoundedRectangle(cornerRadius: 16, style: .continuous)
        VStack(spacing: 0) { content }
            .padding(.horizontal, 16)
            .background(shape.fill(Color.white))
            .clipShape(shape)
    }
}
