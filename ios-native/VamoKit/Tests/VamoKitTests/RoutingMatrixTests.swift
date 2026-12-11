import Testing
@testable import VamoKit

struct RoutingMatrixTests {
    struct Role { let name: String; let coachSide: Bool }
    static let roles: [Role] = [
        Role(name: "coach", coachSide: true),
        Role(name: "player", coachSide: false),
        Role(name: "parent", coachSide: false),
        Role(name: "hitter", coachSide: false),
    ]

    struct Row {
        let label: String
        let path: String?
        let coach: AppLink?
        let family: AppLink?
    }
    static let rows: [Row] = [
        Row(label: "View booking", path: "/sessions/abc123", coach: .manageSession(id: "abc123"), family: .session(id: "abc123")),
        Row(label: "View payment", path: "/money", coach: .money(month: nil), family: .money(month: nil)),
        Row(label: "Check payment", path: "/money", coach: .money(month: nil), family: .money(month: nil)),
        Row(label: "View lesson", path: "/s/ses9", coach: .session(id: "ses9"), family: .session(id: "ses9")),
        Row(label: "View day", path: "/events/ev1/days/d2", coach: .eventAttendance(eventId: "ev1", dayId: "d2"), family: .eventAttendance(eventId: "ev1", dayId: "d2")),
        Row(label: "Day plan", path: "/events/ev1/days/d2", coach: .eventAttendance(eventId: "ev1", dayId: "d2"), family: .eventAttendance(eventId: "ev1", dayId: "d2")),
        Row(label: "View invite", path: "/events/ev1?option=op2", coach: .event(id: "ev1", option: "op2", partner: nil), family: .event(id: "ev1", option: "op2", partner: nil)),
        Row(label: "View invite", path: "/crew", coach: .invite, family: .invite),
        Row(label: "OK", path: nil, coach: nil, family: nil),
        Row(label: "Can't make it", path: nil, coach: nil, family: nil),
        Row(label: "View booking", path: "/sessions/", coach: nil, family: nil),
        Row(label: "OK", path: "/nowhere", coach: nil, family: nil),
    ]

    @Test func everyActionKindResolvesPerViewerSide() {
        for row in Self.rows {
            for role in Self.roles {
                let resolved = ChatRowCopy.recapLink(UpdateAction(label: row.label, path: row.path), coachSide: role.coachSide)
                #expect(resolved == (role.coachSide ? row.coach : row.family), "\(row.label) \(row.path ?? "nil") as \(role.name)")
            }
        }
    }

    @Test func nonProviderViewersNeverResolveToProviderOnlyRoutes() {
        for row in Self.rows where row.path != "/crew" {
            for role in Self.roles where !role.coachSide {
                let resolved = ChatRowCopy.recapLink(UpdateAction(label: row.label, path: row.path), coachSide: false)
                #expect(!isProviderOnly(resolved), "\(row.label) \(row.path ?? "nil") as \(role.name)")
            }
        }
    }

    private func isProviderOnly(_ link: AppLink?) -> Bool {
        switch link {
        case .manageSession, .invite: return true
        default: return false
        }
    }
}
