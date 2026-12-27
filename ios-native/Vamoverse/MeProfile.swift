import SwiftUI
import VamoKit

enum MeProfileLook {
    static let topGreen = Color(hex: 0x24473B)
    static let bottomGreen = Color(hex: 0x54786A)
    static let sheetGray = Color(hex: 0xF5F6F6)
    static let valueGray = Color(hex: 0x646B6F)
    static let coral = Color(hex: 0xFF6B54)
    static let side: CGFloat = 18
    static let photo: CGFloat = 84
    static let sheetRadius: CGFloat = 22
    static let cardRadius: CGFloat = 16
    static let rowHeight: CGFloat = 56
}

struct MeProfileExtras: Sendable {
    let juniors: [Player]
    let ownPlayer: Player?
    let coaches: [MyCoach]
    let clients: [Client]
    let history: [LessonHistoryRow]
    let settings: ProviderSettings?
    let visibility: ProfileVisibility?
    let money: MePage.Row?
    let startCoaching: Bool

    var familyOn: Bool {
        guard let visibility else { return false }
        return visibility.isOn(.family)
    }
}

struct MeProfileScreen: View {
    let account: Account
    let data: MeScreen.Data
    let store: MeSnapshotStore
    let reload: @MainActor () async -> Void
    var back: (() -> Void)? = nil
    @Environment(SessionStore.self) private var session
    @Environment(Navigator.self) private var navigator
    @State private var extras: MeProfileExtras?
    @State private var visits = 0

    var body: some View {
        GeometryReader { proxy in
            ScrollView {
                VStack(spacing: 0) {
                    if back != nil { Color.clear.frame(height: 44) }
                    header
                        .padding(.horizontal, MeProfileLook.side)
                        .padding(.top, 13)
                        .padding(.bottom, 14)
                    sheet
                        .frame(minHeight: proxy.size.height, alignment: .top)
                        .background(MeProfileSheetShape().fill(MeProfileLook.sheetGray).ignoresSafeArea(.container, edges: .bottom))
                }
            }
        }
        .background(MeProfileLookGradient().ignoresSafeArea())
        .toolbar(.hidden, for: .navigationBar)
        .overlay(alignment: .topLeading) {
            if let back {
                Button(action: back) {
                    Image(systemName: "chevron.left")
                        .font(.system(size: 17, weight: .semibold))
                        .foregroundStyle(Color.white)
                        .frame(width: 44, height: 44)
                        .accessibilityHidden(true)
                }
                .buttonStyle(.plain)
                .contentShape(Rectangle())
                .accessibilityLabel("Back")
                .accessibilityIdentifier("epPageBack")
            }
        }
        .epSwipeBack()
        .refreshable { await reload() }
        .onAppear { visits += 1 }
        .task(id: visits) { await loadExtras() }
    }

    private var details: AccountDetails { data.details }

    @MainActor
    private func loadExtras() async {
        let api = session.api
        async let family = attempt { () async throws(APIError) in try await api.allPages(.listPlayers, NoInput()) as [Player] }
        async let coaches = attempt { () async throws(APIError) in try await api.allPages(.listMyCoaches, NoInput()) as [MyCoach] }
        async let clients = attempt { () async throws(APIError) in try await api.allPages(.listClients, ClientsListInput(includeArchived: true, booked: true)) as [Client] }
        async let history = attempt { () async throws(APIError) -> [LessonHistoryRow] in
            guard let pid = session.account?.playerId else { return [] }
            return try await api.allPages(.listLessons, LessonsHistoryInput(playerId: pid))
        }
        async let settings = attempt { () async throws(APIError) in try await api.run(.getCoachSettings, NoInput()) as ProviderSettings }
        async let visibility = attempt { () async throws(APIError) in try await api.run(.getProfileVisibility, NoInput()) as ProfileVisibility }
        let players = (try? await family.get()) ?? []
        let key = StartCoachingGate.key(userId: session.account?.userId, generation: session.signInGeneration, confirmedGeneration: session.confirmedGeneration,
                                        onboarded: session.account?.onboarded ?? false, next: session.account?.next, choosingPassword: session.choosingPassword,
                                        adultConfirmed: session.account?.adultConfirmed ?? false, isProvider: session.account?.isProvider ?? false,
                                        visit: visits, dataVersion: session.dataVersion)
        let verdict = StartCoachingGate.verdict(started: key, current: key, page: data.page)
        guard !Task.isCancelled else { return }
        extras = MeProfileExtras(
            juniors: players.filter(\.isJunior),
            ownPlayer: players.first { $0.id == session.account?.playerId },
            coaches: (try? await coaches.get()) ?? [],
            clients: (try? await clients.get()) ?? [],
            history: (try? await history.get()) ?? [],
            settings: try? await settings.get(),
            visibility: try? await visibility.get(),
            money: data.page.groups.flatMap(\.rows).first { $0.key == "money" },
            startCoaching: verdict?.startCoaching == true
        )
    }

    private var roleLabel: String? {
        if account.isProvider {
            if extras?.settings?.offersCoaching == true { return "Coach" }
            if extras?.settings != nil { return "Paid hitter" }
            return nil
        }
        return extras?.ownPlayer == nil ? nil : "Player"
    }

    private var ratingLabel: String? {
        guard let player = extras?.ownPlayer else { return nil }
        return VamoFormat.levelShortSummary(ratings: player.ratings, tier: player.tier)
    }

    private func shown(_ key: ProfileVisibilityKey) -> Bool {
        guard let visibility = extras?.visibility else { return key.defaultVisible }
        return visibility.isOn(key)
    }

    private var labels: [String] {
        var out: [String] = []
        if let role = roleLabel { out.append(role) }
        if shown(.rating), let rating = ratingLabel { out.append(rating) }
        if shown(.city), let city = details.city, !city.isEmpty { out.append(city) }
        let kids = extras?.juniors.count ?? 0
        if shown(.family), kids > 0 { out.append(kids == 1 ? "1 child" : "\(kids) children") }
        return out
    }

    private var liveName: String { session.account?.displayName ?? details.displayName }
    private var liveUsername: String { session.account?.username ?? details.username }

    private var header: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(alignment: .top, spacing: 14) {
                Avatar(name: liveName, photoUrl: details.photoUrl, size: MeProfileLook.photo, light: true)
                    .overlay(Circle().stroke(Color.white, lineWidth: 2))
                    .accessibilityHidden(true)
                VStack(alignment: .leading, spacing: 2) {
                    Text(liveName)
                        .font(.system(size: 24, weight: .semibold))
                        .foregroundStyle(Color.white)
                        .accessibilityIdentifier("me.name")
                    Text("@\(liveUsername)")
                        .font(.system(size: 15))
                        .foregroundStyle(Color.white.opacity(0.87))
                        .accessibilityIdentifier("me.username")
                }
                .padding(.top, 8)
            }
            .accessibilityElement(children: .combine)
            .accessibilityIdentifier("me.header")
            if let follow = data.page.follow {
                followRow(follow)
            }
            if shown(.aboutMe), let about = AboutMe.shown(details.aboutMe) {
                Text(about)
                    .font(.system(size: 15))
                    .foregroundStyle(Color.white)
                    .accessibilityIdentifier("me.about")
            } else if shown(.aboutMe) {
                NavigationLink(value: AppLink.editProfile) {
                    Text("Add a short intro")
                        .font(.system(size: 15))
                        .foregroundStyle(Color.white.opacity(0.87))
                        .frame(minHeight: 44, alignment: .leading)
                }
                .buttonStyle(.plain)
                .accessibilityIdentifier("me.addIntro")
            }
            if !labels.isEmpty {
                HStack(spacing: 8) {
                    ForEach(labels, id: \.self) { label in
                        Text(label)
                            .font(.system(size: 13))
                            .foregroundStyle(Color.white)
                            .padding(.horizontal, 12)
                            .frame(height: 26)
                            .background(Capsule().fill(Color.white.opacity(0.12)))
                    }
                }
                .accessibilityElement(children: .combine)
                .accessibilityIdentifier("me.labels")
            }
            GeometryReader { proxy in
                HStack(spacing: 8) {
                    NavigationLink(value: AppLink.editProfile) {
                        MeProfileHeaderButton(title: "Edit profile", symbol: proxy.size.width + 2 * MeProfileLook.side >= 371 ? "pencil" : nil)
                    }
                    .buttonStyle(.plain)
                    .accessibilityIdentifier("me.editProfile")
                    NavigationLink(value: AppLink.shareProfile) {
                        MeProfileHeaderButton(title: "Share", symbol: proxy.size.width + 2 * MeProfileLook.side >= 371 ? "square.and.arrow.up" : nil)
                    }
                    .buttonStyle(.plain)
                    .accessibilityIdentifier("me.share")
                }
            }
            .frame(height: 44)
            HStack(spacing: 12) {
                coachesTile
                secondTile
            }
        }
    }

    private func followRow(_ follow: FollowCounts) -> some View {
        HStack(spacing: 12) {
            NavigationLink(value: AppLink.followList(tab: "following")) {
                MeProfileFollowNumber(value: follow.following, word: "Following")
            }
            .buttonStyle(.plain)
            .accessibilityIdentifier("me.following")
            NavigationLink(value: AppLink.followList(tab: "followers")) {
                MeProfileFollowNumber(value: follow.followers, word: "Followers")
                    .overlay(alignment: .topTrailing) {
                        if follow.newFollowers > 0 {
                            Circle().fill(MeProfileLook.coral).frame(width: 6, height: 6)
                                .offset(x: 5, y: -1)
                                .accessibilityLabel("New followers")
                        }
                    }
            }
            .buttonStyle(.plain)
            .accessibilityIdentifier("me.followers")
            NavigationLink(value: AppLink.followList(tab: "connected")) {
                MeProfileFollowNumber(value: follow.connected, word: "Connected")
            }
            .buttonStyle(.plain)
            .accessibilityIdentifier("me.connected")
        }
        .frame(minHeight: 44)
        .accessibilityIdentifier("me.followCounts")
    }

    private var coachesTile: some View {
        let coaches = extras?.coaches ?? []
        return NavigationLink(value: AppLink.coaches) {
            MeProfileTile(title: "Coaches", fact: CoachesText.tileFact(coaches: coaches)) {
                MeProfileWhistle()
            }
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier("me.tile.coaches")
    }

    private var secondTile: some View {
        Group {
            if account.isProvider {
                let count = extras?.clients.count ?? 0
                let hittingOnly = extras?.settings.map { !$0.offersCoaching } ?? false
                let title = hittingOnly ? "Players" : "Students"
                let empty = hittingOnly ? "No players yet" : "No students yet"
                NavigationLink(value: AppLink.students) {
                    MeProfileTile(title: title, fact: count == 0 ? empty : "\(count)") {
                        Image(systemName: hittingOnly ? "person.2" : "graduationcap").font(.system(size: 20)).foregroundStyle(Color.white).accessibilityHidden(true)
                    }
                }
                .buttonStyle(.plain)
                .accessibilityIdentifier("me.tile.students")
            } else if extras?.familyOn == true {
                let kids = extras?.juniors ?? []
                NavigationLink(value: AppLink.family(welcome: false)) {
                    MeProfileTile(title: "Family", fact: "\(kids.count) · \(MeProfileNames.list(kids))") {
                        Image(systemName: "heart.circle").font(.system(size: 20)).foregroundStyle(Color.white).accessibilityHidden(true)
                    }
                }
                .buttonStyle(.plain)
                .accessibilityIdentifier("me.tile.family")
            } else {
                let fresh = extras != nil && (extras?.juniors.isEmpty ?? true) && (extras?.history.isEmpty ?? true)
                NavigationLink(value: fresh ? AppLink.sessions : AppLink.myProgress) {
                    MeProfileTile(title: "Progress", fact: progressFact) {
                        Image(systemName: "chart.bar").font(.system(size: 20, weight: .light)).foregroundStyle(Color.white).accessibilityHidden(true)
                    }
                }
                .buttonStyle(.plain)
                .accessibilityIdentifier("me.tile.progress")
            }
        }
    }

    private var progressFact: String {
        let kids = extras?.juniors ?? []
        if !kids.isEmpty { return MeProfileNames.list(kids) }
        let history = extras?.history ?? []
        if history.isEmpty { return "No lessons yet" }
        if let first = history.first { return "\(history.count) · Last \(first.dateText)" }
        return "\(history.count)"
    }

    private var sheet: some View {
        VStack(spacing: 20) {
            VStack(spacing: 0) {
                NavigationLink(value: AppLink.sessions) {
                    MeProfileCardRow(icon: "clock", title: "Past Sessions", value: nil)
                }
                .buttonStyle(.plain)
                .accessibilityIdentifier("me.pastSessions")
                EPCardDivider().padding(.horizontal, 16)
                NavigationLink(value: moneyLink) {
                    MeProfileCardRow(icon: "creditcard", title: "Money", value: moneyValue)
                }
                .buttonStyle(.plain)
                .accessibilityIdentifier("me.money")
                if extras?.familyOn == true, !(extras?.juniors.isEmpty ?? true) {
                    EPCardDivider().padding(.horizontal, 16)
                    NavigationLink(value: AppLink.myProgress) {
                        MeProfileCardRow(icon: "chart.bar", title: "Progress", value: nil)
                    }
                    .buttonStyle(.plain)
                    .accessibilityIdentifier("me.progress")
                }
                if extras?.startCoaching == true {
                    EPCardDivider().padding(.horizontal, 16)
                    NavigationLink(value: AppLink.business(welcome: true)) {
                        MeProfileCardRow(icon: "plus", title: "Start coaching", value: nil)
                    }
                    .buttonStyle(.plain)
                    .accessibilityIdentifier("me.startCoaching")
                }
            }
            .background(RoundedRectangle(cornerRadius: MeProfileLook.cardRadius, style: .continuous).fill(Color.white))
            if let resume = continueSetupRow, let path = resume.path {
                NavigationLink(value: AppLink.parse(path)) {
                    MeProfileCardRow(icon: "arrow.right.circle", title: resume.title, value: nil)
                }
                .buttonStyle(.plain)
                .background(RoundedRectangle(cornerRadius: MeProfileLook.cardRadius, style: .continuous).fill(Color.white))
                .accessibilityIdentifier("me.continueSetup")
            }
            NavigationLink(value: AppLink.settingsHub) {
                MeProfileCardRow(icon: "gearshape", title: "Settings", value: nil)
            }
            .buttonStyle(.plain)
            .background(RoundedRectangle(cornerRadius: MeProfileLook.cardRadius, style: .continuous).fill(Color.white))
            .accessibilityIdentifier("me.settings")
        }
        .padding(.horizontal, MeProfileLook.side)
        .padding(.top, 12)
        .padding(.bottom, 24)
        .frame(maxWidth: .infinity, alignment: .top)
    }

    private var continueSetupRow: MePage.Row? {
        data.page.groups.flatMap(\.rows).first { $0.key == "continueSetup" }
    }

    private var moneyLink: AppLink {
        if let path = extras?.money?.path { return AppLink.parse(path) }
        return .money(month: nil)
    }

    private var moneyValue: String? {
        guard let detail = extras?.money?.detail, !detail.isEmpty, detail != "Nothing to pay" else { return nil }
        if detail.hasPrefix("To pay ") { return String(detail.dropFirst("To pay ".count)) + " to pay" }
        return detail
    }
}

private struct MeProfileLookGradient: View {
    var body: some View {
        LinearGradient(colors: [MeProfileLook.topGreen, MeProfileLook.bottomGreen], startPoint: .top, endPoint: .bottom)
    }
}

private struct MeProfileSheetShape: Shape {
    func path(in rect: CGRect) -> Path {
        var path = Path()
        path.move(to: CGPoint(x: 0, y: MeProfileLook.sheetRadius))
        path.addQuadCurve(to: CGPoint(x: MeProfileLook.sheetRadius, y: 0), control: CGPoint(x: 0, y: 0))
        path.addLine(to: CGPoint(x: rect.width - MeProfileLook.sheetRadius, y: 0))
        path.addQuadCurve(to: CGPoint(x: rect.width, y: MeProfileLook.sheetRadius), control: CGPoint(x: rect.width, y: 0))
        path.addLine(to: CGPoint(x: rect.width, y: rect.height))
        path.addLine(to: CGPoint(x: 0, y: rect.height))
        path.closeSubpath()
        return path
    }
}

private struct MeProfileFollowNumber: View {
    let value: Int
    let word: String

    var body: some View {
        HStack(spacing: 4) {
            Text("\(value)").font(.system(size: 18, weight: .bold)).foregroundStyle(Color.white)
            Text(word == "Followers" && value == 1 ? "Follower" : word).font(.system(size: 14)).foregroundStyle(Color.white.opacity(0.87))
        }
        .fixedSize(horizontal: true, vertical: false)
    }
}

private struct MeProfileHeaderButton: View {
    let title: String
    let symbol: String?

    var body: some View {
        HStack(spacing: 6) {
            if let symbol {
                Image(systemName: symbol).font(.system(size: 17)).accessibilityHidden(true)
            }
            Text(title).font(.system(size: 14, weight: .medium))
        }
        .foregroundStyle(Color.white)
        .frame(maxWidth: .infinity, minHeight: 44)
        .background(RoundedRectangle(cornerRadius: 14, style: .continuous).fill(Color.white.opacity(0.15)))
    }
}

private struct MeProfileTile<Icon: View>: View {
    let title: String
    let fact: String
    @ViewBuilder let icon: Icon

    var body: some View {
        HStack(spacing: 8) {
            icon
            VStack(alignment: .leading, spacing: 1) {
                Text(title).font(.system(size: 15, weight: .semibold)).foregroundStyle(Color.white)
                Text(fact).font(.system(size: 12)).foregroundStyle(Color.white.opacity(0.87)).lineLimit(1)
            }
        }
        .frame(maxWidth: .infinity, minHeight: 59, alignment: .leading)
        .padding(.horizontal, 12)
        .background(RoundedRectangle(cornerRadius: 14, style: .continuous).fill(Color.white.opacity(0.12)))
        .accessibilityLabel("\(title) · \(fact)")
    }
}

private struct MeProfileWhistle: View {
    var body: some View {
        ZStack {
            Circle()
                .stroke(Color.white, lineWidth: 1.5)
                .frame(width: 14, height: 14)
                .offset(x: -3, y: 2)
            RoundedRectangle(cornerRadius: 2, style: .continuous)
                .fill(Color.white)
                .frame(width: 10, height: 5)
                .offset(x: 6, y: -3)
            Circle()
                .fill(Color.white)
                .frame(width: 3, height: 3)
                .offset(x: -3, y: 2)
        }
        .frame(width: 20, height: 20)
        .accessibilityHidden(true)
    }
}

private struct MeProfileCardRow: View {
    let icon: String
    let title: String
    let value: String?

    var body: some View {
        HStack(spacing: 12) {
            Image(systemName: icon).font(.system(size: 24, weight: .light)).foregroundStyle(EP.ink).frame(width: 24).accessibilityHidden(true)
            Text(title).font(.system(size: 17)).foregroundStyle(EP.ink)
            Spacer(minLength: 8)
            if let value {
                Text(value).font(.system(size: 15)).foregroundStyle(MeProfileLook.valueGray)
            }
            Image(systemName: "chevron.right").font(.footnote.weight(.semibold)).foregroundStyle(Color(.systemGray3)).accessibilityHidden(true)
        }
        .frame(minHeight: MeProfileLook.rowHeight)
        .padding(.horizontal, 16)
        .contentShape(Rectangle())
    }
}

private enum MeProfileNames {
    static func list(_ kids: [Player]) -> String {
        let firsts = kids.map { String($0.displayName.split(separator: " ").first ?? Substring($0.displayName)) }
        switch firsts.count {
        case 0: return ""
        case 1: return firsts[0]
        case 2: return "\(firsts[0]) and \(firsts[1])"
        default: return "\(firsts[0]), \(firsts[1]) and \(firsts.count - 2) more"
        }
    }
}
