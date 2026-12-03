import Foundation
import Testing
@testable import VamoKit

struct MeLayoutTests {
    private func page(_ json: String) throws -> MePage { try VamoJSON.decoder().decode(MePage.self, from: Data(json.utf8)) }

    private func row(_ key: String, _ title: String, path: String? = nil, action: String? = nil, share: String? = nil) -> String {
        let shareJSON = share.map { #","share":{"url":"\#($0)","text":"Book me: \#($0)"}"# } ?? ""
        let pathJSON = path.map { #""\#($0)""# } ?? "null"
        let actionJSON = action.map { #""\#($0)""# } ?? "null"
        return #"{"key":"\#(key)","title":"\#(title)","detail":null,"path":\#(pathJSON),"action":\#(actionJSON)\#(shareJSON)}"#
    }

    private func group(_ key: String, _ title: String, heading: String?? = .none, _ rows: [String]) -> String {
        let headingJSON: String
        switch heading {
        case .none: headingJSON = ""
        case .some(.none): headingJSON = #","heading":null"#
        case .some(.some(let h)): headingJSON = #","heading":"\#(h)""#
        }
        return #"{"key":"\#(key)","title":"\#(title)"\#(headingJSON),"rows":[\#(rows.joined(separator: ","))]}"#
    }

    private func make(_ groups: [String]) throws -> MeLayout { MeLayout(try page(#"{"groups":[\#(groups.joined(separator: ","))]}"#)) }

    @Test func decodesOldAndNewServerShapes() throws {
        let old = try page(#"{"groups":[\#(group("you", "You", [row("profile", "Dave")]))]}"#)
        #expect(old.groups[0].heading == nil)
        let new = try page(#"{"groups":[\#(group("family", "Family", heading: "Family", [row("addChild", "Add child")]))]}"#)
        #expect(new.groups[0].heading == "Family")
        let none = try page(#"{"groups":[\#(group("money", "Money", heading: .some(nil), [row("money", "Money")]))]}"#)
        #expect(none.groups[0].heading == nil)
    }

    @Test func playerShowsNoHeadingsExceptSettingsAndMovesStartCoachingIntoSettings() throws {
        let layout = try make([
            group("you", "You", [row("profile", "Sam", path: "/settings/account#profile")]),
            group("money", "Money", [row("money", "Money", path: "/money")]),
            group("coaching", "Coaching", [row("start", "Start coaching", path: "/settings/business?welcome=1")]),
            group("settings", "Settings", [row("notifications", "Notifications", path: "/settings/account#notifications"), row("signOut", "Sign out", action: "signOut"), row("delete", "Delete account", path: "/settings/account#delete")]),
        ])
        #expect(layout.blocks.map(\.key) == ["money"])
        #expect(layout.blocks.allSatisfy { $0.heading == nil })
        #expect(layout.settings.map(\.key) == ["start", "notifications"])
        #expect(layout.signOut?.key == "signOut")
        #expect(layout.delete?.key == "delete")
        #expect(layout.profile?.key == "profile")
        #expect(layout.share == nil)
    }

    @Test func familyKeepsItsHeadingAndAddChildLivesOnlyThere() throws {
        let layout = try make([
            group("you", "You", [row("profile", "Dave")]),
            group("family", "Family", [row("kid:ply_1", "Mia", path: "/settings/family#ply_1"), row("addChild", "Add child", path: "/settings/family#add")]),
            group("settings", "Settings", [row("notifications", "Notifications")]),
        ])
        #expect(layout.blocks.map(\.heading) == ["Family"])
        #expect(layout.blocks[0].rows.map(\.key) == ["kid:ply_1", "addChild"])
        #expect(layout.settings.contains { $0.key == "addChild" } == false)
    }

    @Test func providerShareBecomesTheQrAndLeavesTheList() throws {
        let layout = try make([
            group("you", "You", [row("profile", "Alex"), row("publicPage", "Public page", path: "/me/public"), row("share", "Share", action: "share", share: "https://example.test/p/alex")]),
            group("coaching", "Coaching", [row("lessons", "Lessons", path: "/lessons"), row("students", "Students · 3", path: "/students")]),
        ])
        #expect(layout.share?.url == "https://example.test/p/alex")
        #expect(layout.blocks.flatMap { $0.rows.map(\.key) } == ["publicPage", "lessons", "students"])
    }

    @Test func settingsEndWithSignOutThenDeleteWhateverTheServerOrder() throws {
        let layout = try make([
            group("settings", "Settings", [row("delete", "Delete account", path: "/settings/account#delete"), row("signOut", "Sign out", action: "signOut"), row("calendarSync", "Calendar sync")]),
        ])
        #expect(layout.settings.map(\.key) == ["calendarSync"])
        #expect(layout.signOut?.key == "signOut" && layout.signOut?.action == "signOut")
        #expect(layout.delete?.key == "delete" && layout.delete?.path == "/settings/account#delete")
    }

    @Test func signOutAndDeleteAreLiftedOutOfAnyGroup() throws {
        let layout = try make([
            group("you", "You", [row("profile", "Dave"), row("signOut", "Sign out", action: "signOut")]),
            group("family", "Family", heading: "Family", [row("kid:ply_1", "Mia"), row("delete", "Delete account", path: "/settings/account#delete")]),
            group("coaching", "Coaching", [row("delete", "Delete account", path: "/elsewhere")]),
            group("settings", "Settings", [row("notifications", "Notifications")]),
        ])
        #expect(layout.blocks.map(\.key) == ["family"])
        #expect(layout.blocks[0].rows.map(\.key) == ["kid:ply_1"])
        #expect(layout.settings.map(\.key) == ["notifications"])
        #expect(layout.signOut?.action == "signOut")
        #expect(layout.delete?.path == "/settings/account#delete")
    }

    @Test func duplicatesRenderOnceAndTheFirstServerRowWins() throws {
        let layout = try make([
            group("settings", "Settings", [row("signOut", "Sign out", action: "signOut"), row("signOut", "Sign out again", action: "signOut"), row("delete", "Delete account", path: "/a"), row("delete", "Delete account", path: "/b"), row("calendarSync", "Calendar sync")]),
        ])
        #expect(layout.signOut?.title == "Sign out")
        #expect(layout.delete?.path == "/a")
        #expect(layout.settings.map(\.key) == ["calendarSync"])
        let all = layout.blocks.flatMap(\.rows) + layout.settings
        #expect(all.contains { MeLayout.isSignOut($0) || MeLayout.isDelete($0) } == false)
    }

    @Test func missingRowsAreNeverSynthesized() throws {
        let noSignOut = try make([group("settings", "Settings", [row("delete", "Delete account", path: "/settings/account#delete"), row("calendarSync", "Calendar sync")])])
        #expect(noSignOut.signOut == nil)
        #expect(noSignOut.delete?.key == "delete")
        let neither = try make([group("settings", "Settings", [row("calendarSync", "Calendar sync")])])
        #expect(neither.signOut == nil && neither.delete == nil)
        #expect(neither.settings.map(\.key) == ["calendarSync"])
        let empty = try make([])
        #expect(empty.signOut == nil && empty.delete == nil && empty.blocks.isEmpty && empty.settings.isEmpty)
    }

    @Test func helpAndLegalContentMatchTheTour() {
        #expect(MeLayout.helpCenter.map(\.title) == ["Bookings", "Payments"])
        let urls = MeLayout.legalURLs(base: URL(string: "http://127.0.0.1:3000")!)
        #expect(urls.map(\.title) == ["Terms", "Privacy"])
        #expect(urls.map { $0.url.absoluteString } == ["http://127.0.0.1:3000/terms", "http://127.0.0.1:3000/privacy"])
    }
}
