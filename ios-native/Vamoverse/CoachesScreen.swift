import SwiftUI
import VamoKit

struct CoachesText {
    private static func fmt(_ template: String) -> DateFormatter {
        let f = DateFormatter()
        f.locale = Locale(identifier: "en_US_POSIX")
        f.dateFormat = template
        return f
    }
    private static let tileDay = fmt("EEE h a")
    private static let tileDayMinutes = fmt("EEE h:mm a")
    private static let pageDay = fmt("EEE, MMM d 'at' h a")
    private static let pageDayMinutes = fmt("EEE, MMM d 'at' h:mm a")

    private static func hasMinutes(_ date: Date) -> Bool {
        Calendar.current.component(.minute, from: date) != 0
    }

    static func tileFact(coaches: [MyCoach]) -> String {
        guard coaches.count > 0 else { return "Find a coach" }
        guard let next = coaches.compactMap({ $0.nextLesson?.startsAt }).min() else { return "\(coaches.count)" }
        let words = hasMinutes(next) ? tileDayMinutes.string(from: next) : "Next " + tileDay.string(from: next)
        return "\(coaches.count) · \(words)"
    }

    static func nextLine(lesson: CoachNextLesson, prepaidLeft: Int) -> String {
        let day = hasMinutes(lesson.startsAt) ? pageDayMinutes.string(from: lesson.startsAt) : pageDay.string(from: lesson.startsAt)
        if let child = lesson.childName, !child.isEmpty { return "Next: \(day) · \(child)" }
        if prepaidLeft > 0 { return "Next: \(day) · \(prepaidLeft) prepaid left" }
        return "Next: \(day)"
    }

    static func role(_ label: String) -> String {
        if label == "both" { return "Coach · Paid hitter" }
        if label == "Paid hitting" { return "Paid hitter" }
        return label
    }
}

struct CoachesScreen: View {
    @Environment(SessionStore.self) private var session
    @Environment(Navigator.self) private var navigator
    @Environment(Toasts.self) private var toasts

    var body: some View {
        EPPageScreen(title: nil, header: {
            EPPageHeader(title: "Coaches", back: { navigator.pop() })
        }) {
            Loaded(load: { () async throws(APIError) in try await session.api.allPages(.listMyCoaches, NoInput()) as [MyCoach] }, reloadsOnDataChange: false) { coaches, _ in
                ScrollView {
                    if coaches.isEmpty {
                        VStack(spacing: 12) {
                            Text("Coaches show here after your first booking.")
                                .font(.subheadline)
                                .foregroundStyle(SagePaint.secondaryText)
                                .multilineTextAlignment(.center)
                            Button { navigator.open(.find, isProvider: session.account?.isProvider ?? false) } label: {
                                Text("Find a coach")
                                    .font(.subheadline.weight(.semibold))
                                    .foregroundStyle(EP.green)
                                    .frame(minHeight: 44)
                            }
                            .buttonStyle(.plain)
                            .accessibilityIdentifier("coaches.find")
                        }
                        .frame(maxWidth: .infinity)
                        .padding(.vertical, 48)
                        .accessibilityIdentifier("coaches.empty")
                    } else {
                        VStack(spacing: 0) {
                            ForEach(Array(coaches.enumerated()), id: \.element.id) { index, coach in
                                if index > 0 { EPCardDivider().padding(.horizontal, 16) }
                                coachRow(coach)
                            }
                        }
                        .background(RoundedRectangle(cornerRadius: 16, style: .continuous).fill(Color.white))
                        .padding(.horizontal, 16)
                        .padding(.top, 12)
                    }
                }
            }
        }
        .accessibilityIdentifier("coaches.screen")
    }

    private func coachRow(_ coach: MyCoach) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            Button { navigator.open(.provider(slug: coach.slug), isProvider: session.account?.isProvider ?? false) } label: {
                HStack(spacing: 12) {
                    Avatar(name: coach.name, photoUrl: coach.photoUrl, size: 44)
                    VStack(alignment: .leading, spacing: 2) {
                        Text(coach.name).font(.headline).foregroundStyle(EP.ink)
                        Text(CoachesText.role(coach.roleLabel)).font(.subheadline).foregroundStyle(SagePaint.secondaryText)
                    }
                    Spacer(minLength: 8)
                    RowChevron()
                }
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityIdentifier("coaches.row.\(coach.providerId)")
            if let next = coach.nextLesson {
                Text(CoachesText.nextLine(lesson: next, prepaidLeft: coach.prepaidLeft))
                    .font(.subheadline)
                    .foregroundStyle(SagePaint.secondaryText)
                    .accessibilityIdentifier("coaches.next.\(coach.providerId)")
            }
            HStack(spacing: 8) {
                NavigationLink(value: AppLink.bookCoach(slug: coach.slug)) {
                    Text("Book")
                        .font(.subheadline.weight(.semibold))
                        .foregroundStyle(Color.white)
                        .frame(maxWidth: .infinity, minHeight: 36)
                        .background(EP.green, in: Capsule())
                }
                .buttonStyle(.plain)
                .accessibilityIdentifier("coaches.book.\(coach.providerId)")
                Button { Task { await message(coach) } } label: {
                    Text("Message")
                        .font(.subheadline.weight(.semibold))
                        .foregroundStyle(EP.ink)
                        .frame(maxWidth: .infinity, minHeight: 36)
                        .background(EP.tintMint, in: Capsule())
                }
                .buttonStyle(.plain)
                .accessibilityIdentifier("coaches.message.\(coach.providerId)")
            }
        }
        .padding(16)
    }

    private func message(_ coach: MyCoach) async {
        if let path = coach.messagePath, let id = path.split(separator: "/").last, !id.isEmpty {
            navigator.open(.conversation(id: String(id)), isProvider: session.account?.isProvider ?? false)
            return
        }
        if let started = await perform(session, toasts, { () async throws(APIError) in try await session.api.run(.startThread, StartThreadInput(providerId: coach.providerId)) }) {
            navigator.open(.conversation(id: started.threadId), isProvider: session.account?.isProvider ?? false)
        }
    }
}
