import Foundation
import Testing
@testable import VamoKit

struct MeLayoutTests {
    private func page(_ json: String) throws -> MePage { try VamoJSON.decoder().decode(MePage.self, from: Data(json.utf8)) }

    private func row(_ key: String, _ title: String, path: String? = nil, detail: String? = nil, action: String? = nil, share: String? = nil) -> String {
        let shareJSON = share.map { #","share":{"url":"\#($0)","text":"Book me: \#($0)"}"# } ?? ""
        let pathJSON = path.map { #""\#($0)""# } ?? "null"
        let detailJSON = detail.map { #""\#($0)""# } ?? "null"
        let actionJSON = action.map { #""\#($0)""# } ?? "null"
        return #"{"key":"\#(key)","title":"\#(title)","detail":\#(detailJSON),"path":\#(pathJSON),"action":\#(actionJSON)\#(shareJSON)}"#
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

    private func serverSettings(extra: [String] = []) -> String {
        group("settings", "Settings", [
            row("notifications", "Notifications", path: "/settings/account#notifications"),
            row("calendarSync", "Calendar sync", path: "/settings/calendar"),
            row("account", "Account", path: "/settings/account#account"),
            row("signOut", "Sign out", action: "signOut"),
            row("delete", "Delete account", path: "/settings/account#delete"),
        ] + extra)
    }

    @Test func decodesOldAndNewServerShapes() throws {
        let old = try page(#"{"groups":[\#(group("you", "You", [row("profile", "Dave")]))]}"#)
        #expect(old.groups[0].heading == nil)
        let new = try page(#"{"groups":[\#(group("family", "Family", heading: "Family", [row("addChild", "Add my child")]))]}"#)
        #expect(new.groups[0].heading == "Family")
        let none = try page(#"{"groups":[\#(group("money", "Money", heading: .some(nil), [row("money", "Money")]))]}"#)
        #expect(none.groups[0].heading == nil)
    }

    @Test func meListsNoSettingsRowsAndKeepsOnlyTheFamilyHeading() throws {
        let layout = try make([
            group("you", "You", [row("profile", "Sam", path: "/settings/account#profile")]),
            group("money", "Money", [row("money", "Money", path: "/money")]),
            group("coaching", "Coaching", [row("start", "Start coaching", path: "/settings/business?welcome=1")]),
            serverSettings(),
        ])
        #expect(layout.blocks.map(\.key) == ["money"])
        #expect(layout.blocks.allSatisfy { $0.heading == nil })
        #expect(layout.profile?.key == "profile")
        #expect(layout.share == nil)
    }

    @Test func settingsFollowTheTourSectionsAndOrder() throws {
        let settings = try make([group("you", "You", [row("profile", "Dave", path: "/settings/account#profile")]), serverSettings()]).settings
        #expect(settings.account.map(\.title) == ["Profile"])
        #expect(settings.account.map(\.path) == ["/settings/account#profile"])
        #expect(settings.privacy == [.visibility])
        #expect(settings.general == [
            .link(SettingsEntry(id: "me.notifications", title: "Notifications", path: "/settings/account#notifications")),
            .link(SettingsEntry(id: "me.calendarSync", title: "Calendar sync", path: "/settings/calendar")),
        ])
        #expect(settings.signOut?.action == "signOut")
        #expect(settings.delete?.path == "/settings/account#delete")
        #expect(settings.top.isEmpty)
    }

    @Test func startCoachingAndTheFirstChildPathLeadSettings() throws {
        let player = try make([
            group("coaching", "Coaching", [row("start", "Start coaching", path: "/settings/business?welcome=1")]),
            serverSettings(extra: [row("addChild", "Add my child", path: "/settings/family#add")]),
        ]).settings
        #expect(player.top.map(\.key) == ["start", "addChild"])
        #expect(player.top.map(\.path) == ["/settings/business?welcome=1", "/settings/family#add"])
        #expect(player.account.isEmpty)
        #expect(player.parentalControls == SettingsEntry(id: "me.parentalControls", title: "Parental controls", path: "/settings/family"))
        #expect(player.general.map { item -> String in if case .link(let entry) = item { return entry.id } else { return "visibility" } } == ["me.notifications", "me.calendarSync"])
    }

    @Test func parentsKeepFamilyRowsAndGainParentalControlsInSettings() throws {
        let layout = try make([
            group("you", "You", [row("profile", "Dave", path: "/settings/account#profile")]),
            group("family", "Family", heading: "Family", [row("kid:ply_1", "Mia", path: "/settings/family#ply_1"), row("addChild", "Add my child", path: "/settings/family#add")]),
            serverSettings(),
        ])
        #expect(layout.blocks.map(\.heading) == ["Family"])
        #expect(layout.blocks[0].rows.map(\.key) == ["kid:ply_1", "addChild"])
        #expect(layout.settings.top.isEmpty)
        #expect(layout.settings.parentalControls == SettingsEntry(id: "me.parentalControls", title: "Parental controls", path: "/settings/family"))
    }

    @Test func parentalControlsWinsOverTheEarlierFamilyAddChildRow() throws {
        let settings = try make([
            group("family", "Family", heading: "Family", [row("addChild", "Add my child", path: "/settings/family#add")]),
            group("settings", "Settings", [
                row("parentalControls", "Parental controls", path: "/settings/family", detail: "2 children"),
                row("password", "Password", path: "/settings/account#password"),
                row("privacy", "Privacy", path: "/settings/account#privacy"),
                row("terms", "Terms of Service", path: "/terms"),
                row("privacyPolicy", "Privacy Policy", path: "/privacy"),
            ]),
        ]).settings
        #expect(settings.parentalControls == SettingsEntry(id: "me.parentalControls", title: "Parental controls", path: "/settings/family", detail: "2 children"))
        #expect(settings.top.map(\.key) == ["parentalControls", "password", "privacy", "terms", "privacyPolicy"])
    }

    @Test func unknownSettingsRowsStayReachable() throws {
        let settings = try make([serverSettings(extra: [row("futureRow", "Future", path: "/settings/future")])]).settings
        #expect(settings.top.map(\.key) == ["futureRow"])
    }

    @Test func missingSettingsRowsAreOmittedNotInvented() throws {
        let settings = try make([group("settings", "Settings", [row("calendarSync", "Calendar sync", path: "/settings/calendar")])]).settings
        #expect(settings.account.isEmpty)
        #expect(settings.privacy == [.visibility])
        #expect(settings.general == [.link(SettingsEntry(id: "me.calendarSync", title: "Calendar sync", path: "/settings/calendar"))])
        #expect(settings.signOut == nil && settings.delete == nil && settings.top.isEmpty && settings.parentalControls == nil)
        let empty = try make([]).settings
        #expect(empty.account.isEmpty && empty.privacy == [.visibility] && empty.general.isEmpty && empty.signOut == nil && empty.delete == nil && empty.top.isEmpty && empty.parentalControls == nil)
    }

    @Test func rowsWithoutAPathAreNotTurnedIntoLinks() throws {
        let settings = try make([group("settings", "Settings", [row("notifications", "Notifications"), row("account", "Account")])]).settings
        #expect(settings.account.isEmpty)
        #expect(settings.privacy == [.visibility] && settings.general.isEmpty)
    }

    @Test func providerShareBecomesTheQrAndLeavesTheList() throws {
        let layout = try make([
            group("you", "You", [row("profile", "Alex"), row("publicPage", "Public page", path: "/me/public"), row("share", "Share", action: "share", share: "https://example.test/p/alex")]),
            group("coaching", "Coaching", [row("lessons", "Lessons", path: "/lessons"), row("students", "Students · 3", path: "/students")]),
        ])
        #expect(layout.share?.url == "https://example.test/p/alex")
        #expect(layout.blocks.flatMap { $0.rows.map(\.key) } == ["publicPage", "lessons", "students"])
    }

    @Test func theRootOrdersMoneyThenTheRoleRowsThenFamilyWhateverOrderTheServerSends() throws {
        let parent = try make([
            group("you", "You", [row("profile", "Dave", path: "/settings/account#profile")]),
            group("family", "Family", heading: "Family", [row("kid:ply_1", "Mia", path: "/settings/family#ply_1"), row("addChild", "Add my child", path: "/settings/family#add")]),
            group("money", "Money", [row("money", "Money", path: "/money")]),
            group("coaching", "Coaching", [row("start", "Start coaching", path: "/settings/business?welcome=1")]),
            serverSettings(),
        ])
        #expect(parent.blocks.map(\.key) == ["family", "money"], "the layout keeps the server's order")
        #expect(parent.rootBlocks.map(\.key) == ["money", "family"])
        let both = try make([
            group("you", "You", [row("profile", "Alex"), row("publicPage", "Public page", path: "/me/public")]),
            group("family", "Family", heading: "Family", [row("kid:ply_1", "Mia", path: "/settings/family#ply_1")]),
            group("money", "Money", [row("money", "Money", path: "/money")]),
            group("coaching", "Coaching", [row("lessons", "Lessons", path: "/lessons"), row("students", "Students · 3", path: "/students")]),
            serverSettings(),
        ])
        #expect(both.rootBlocks.map(\.key) == ["money", "you", "coaching", "family"], "a combined account keeps every block, with Family after the role rows")
        #expect(both.rootBlocks.flatMap { $0.rows.map(\.key) } == ["money", "publicPage", "lessons", "students", "kid:ply_1"])
        let coach = try make([
            group("you", "You", [row("profile", "Alex")]),
            group("money", "Money", [row("money", "Money", path: "/money")]),
            group("coaching", "Coaching", [row("lessons", "Lessons", path: "/lessons"), row("students", "Students · 3", path: "/students")]),
            serverSettings(),
        ])
        #expect(coach.rootBlocks.map(\.key) == coach.blocks.map(\.key))
    }

    @Test func theServersPublicPageRowIsTheOwnersPageRouteNotAProviderSlug() {
        #expect(AppLink.parse("/me/public") == .myPublicPage)
        #expect(AppLink.myPublicPage.path == "/me/public")
        if case .provider = AppLink.parse("/me/public") { Issue.record("/me/public must not resolve to a provider slug") }
    }

    @Test func signOutAndDeleteAreLiftedOutOfAnyGroupAndUsedOnce() throws {
        let layout = try make([
            group("you", "You", [row("profile", "Dave"), row("signOut", "Sign out", action: "signOut")]),
            group("family", "Family", heading: "Family", [row("kid:ply_1", "Mia"), row("delete", "Delete account", path: "/settings/account#delete")]),
            group("coaching", "Coaching", [row("delete", "Delete account", path: "/elsewhere")]),
            group("settings", "Settings", [row("signOut", "Sign out again", action: "signOut"), row("notifications", "Notifications", path: "/n")]),
        ])
        #expect(layout.blocks.map(\.key) == ["family"])
        #expect(layout.blocks[0].rows.map(\.key) == ["kid:ply_1"])
        #expect(layout.settings.signOut?.title == "Sign out")
        #expect(layout.settings.delete?.path == "/settings/account#delete")
        #expect(layout.settings.top.isEmpty)
    }

    @Test func handledSettingsKeysNeverAppearInMeBlocksEvenFromOtherGroups() throws {
        let layout = try make([
            group("coaching", "Coaching", [row("lessons", "Lessons", path: "/lessons"), row("notifications", "Notifications", path: "/n"), row("calendarSync", "Calendar sync", path: "/c"), row("account", "Account", path: "/a")]),
            serverSettings(),
        ])
        #expect(layout.blocks.flatMap { $0.rows.map(\.key) } == ["lessons"])
        #expect(layout.settings.general.contains(.link(SettingsEntry(id: "me.notifications", title: "Notifications", path: "/n"))) && !layout.settings.account.contains(SettingsEntry(id: "me.notifications", title: "Notifications", path: "/n")))
    }

    @Test func duplicateRowsRenderOnceAcrossBlocksAndSettings() throws {
        let layout = try make([
            group("coaching", "Coaching", [row("lessons", "Lessons", path: "/lessons"), row("lessons", "Lessons again", path: "/other"), row("start", "Start coaching", path: "/s1")]),
            group("money", "Money", [row("lessons", "Lessons third", path: "/third"), row("money", "Money", path: "/money")]),
            serverSettings(extra: [row("start", "Start coaching", path: "/s2"), row("addChild", "Add my child", path: "/a1"), row("addChild", "Add my child", path: "/a2"), row("futureRow", "Future", path: "/f1"), row("futureRow", "Future again", path: "/f2")]),
        ])
        #expect(layout.blocks.flatMap { $0.rows.map(\.key) } == ["lessons", "money"])
        #expect(layout.blocks[0].rows[0].path == "/lessons")
        #expect(layout.settings.top.map(\.key) == ["start", "addChild", "futureRow"])
        #expect(layout.settings.top.map(\.path) == ["/s1", "/a1", "/f1"])
    }

    @Test func addChildLeadsTheRemainingSettingsRowsWhichKeepTheirOriginalOrder() throws {
        let top = try make([serverSettings(extra: [row("f1", "One", path: "/1"), row("addChild", "Add my child", path: "/a"), row("f2", "Two", path: "/2"), row("f3", "Three", path: "/3")])]).settings.top
        #expect(top.map(\.key) == ["addChild", "f1", "f2", "f3"])
        let without = try make([serverSettings(extra: [row("f3", "Three", path: "/3"), row("f1", "One", path: "/1"), row("f2", "Two", path: "/2")])]).settings.top
        #expect(without.map(\.key) == ["f3", "f1", "f2"])
    }

    @Test func settingsKeepSignOutAndDeleteWhenTheOpenSnapshotCannotBeRefreshed() throws {
        let opened = try page(#"{"groups":[\#(group("you", "You", [row("profile", "Dave", path: "/p")])),\#(serverSettings())]}"#)
        var held = HeldSnapshot(scope: "usr_1", value: opened)
        let ticket = held.begin(for: "usr_1")
        held.finish(ticket, with: nil, for: "usr_1")
        let visible = try #require(held.visible(for: "usr_1"))
        let settings = MeLayout(visible).settings
        #expect(settings.signOut?.action == "signOut")
        #expect(settings.delete?.path == "/settings/account#delete")
        #expect(settings.privacy.contains(.visibility) && !settings.general.contains(.visibility))
    }

    @Test func helpAndLegalContentMatchTheTour() {
        #expect(MeLayout.helpCenter.map(\.title) == ["Bookings", "Payments"])
        let urls = MeLayout.legalURLs(base: URL(string: "http://127.0.0.1:3000")!)
        #expect(urls.map(\.title) == ["Terms", "Privacy"])
        #expect(urls.map { $0.url.absoluteString } == ["http://127.0.0.1:3000/terms", "http://127.0.0.1:3000/privacy"])
    }

    @Test func privacyHoldsTheFindRowAloneAndItLeavesGeneralForEveryLayoutShape() throws {
        let rich = try make([group("you", "You", [row("profile", "Dave", path: "/settings/account#profile")]), serverSettings()]).settings
        let bare = try make([]).settings
        let onlySync = try make([group("settings", "Settings", [row("calendarSync", "Calendar sync", path: "/settings/calendar")])]).settings
        for settings in [rich, bare, onlySync] {
            #expect(settings.privacy == [.visibility])
            #expect(!settings.general.contains(.visibility))
        }
    }

    @Test func parentalControlsFollowsTheFamilyRowWhereverTheServerListsIt() throws {
        let player = try make([group("you", "You", [row("profile", "Dave", path: "/settings/account#profile")]), serverSettings(extra: [row("addChild", "Add my child", path: "/settings/family#add")])]).settings
        #expect(player.parentalControls == SettingsEntry(id: "me.parentalControls", title: "Parental controls", path: "/settings/family"))
        #expect(player.account.map(\.title) == ["Profile"])
        let parent = try make([
            group("you", "You", [row("profile", "Dave", path: "/settings/account#profile")]),
            group("family", "Family", heading: "Family", [row("kid:ply_1", "Mia", path: "/settings/family#ply_1"), row("addChild", "Add my child", path: "/settings/family#add")]),
            serverSettings(),
        ]).settings
        #expect(parent.parentalControls == SettingsEntry(id: "me.parentalControls", title: "Parental controls", path: "/settings/family"))
        #expect(parent.account.map(\.title) == ["Profile"])
        let pathless = try make([serverSettings(extra: [row("addChild", "Add my child")])]).settings
        #expect(pathless.parentalControls == nil)
    }

    @Test func parentalControlsKeyCarriesTheServerDetailAsTheRowValue() throws {
        let settings = try make([serverSettings(extra: [row("parentalControls", "Parental controls", path: "/settings/family", detail: "2 children")])]).settings
        #expect(settings.parentalControls == SettingsEntry(id: "me.parentalControls", title: "Parental controls", path: "/settings/family", detail: "2 children"))
    }

    @Test func familyListPathDropsOnlyTheAddAnchor() {
        #expect(SettingsLayout.familyListPath("/settings/family#add") == "/settings/family")
        #expect(SettingsLayout.familyListPath("/settings/family") == "/settings/family")
    }
}
