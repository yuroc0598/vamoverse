import Foundation
import Testing
@testable import VamoKit

struct MyPageEditTests {
    private static func session(id: String, hidden: Bool, start: Date = Date(timeIntervalSinceNow: 3600)) -> MyPageSession {
        MyPageSession(id: id, title: "Clinic", startsAt: start, endsAt: start.addingTimeInterval(3600), timezone: "America/Los_Angeles", hidden: hidden)
    }

    @Test func updateSendsOnlyTheFieldsBeingChanged() throws {
        let toggle = try JSONSerialization.jsonObject(with: JSONEncoder().encode(MyPageUpdateInput(showCredentials: false)), options: [.fragmentsAllowed]) as? [String: Any]
        #expect(toggle?.count == 1 && toggle?["showCredentials"] as? Bool == false)
        let hide = try JSONSerialization.jsonObject(with: JSONEncoder().encode(MyPageUpdateInput(hideSessionId: "ses_1")), options: [.fragmentsAllowed]) as? [String: Any]
        #expect(hide?.count == 1 && hide?["hideSessionId"] as? String == "ses_1")
        let unhide = try JSONSerialization.jsonObject(with: JSONEncoder().encode(MyPageUpdateInput(unhideSessionId: "ses_1")), options: [.fragmentsAllowed]) as? [String: Any]
        #expect(unhide?.count == 1 && unhide?["unhideSessionId"] as? String == "ses_1")
        #expect(Call<NoInput, MyPageState>.getCoachPage.operation.name == "getCoachPage")
        #expect(Call<MyPageUpdateInput, MyPageState>.updateCoachPage.operation.name == "updateCoachPage")
    }

    @Test func stateDecodesVisibilityHiddenIdsAndUpcomingWithHiddenDefaultingOff() throws {
        let json = """
        {"showCredentials":true,"showUpcoming":false,"hiddenSessionIds":["ses_9"],"upcoming":[
        {"id":"ses_9","title":"Clinic","startsAt":"2026-12-20T18:00:00.000Z","endsAt":"2026-12-20T19:00:00.000Z","timezone":"America/Los_Angeles","hidden":true},
        {"id":"ses_10","title":"Private","startsAt":"2026-12-21T18:00:00.000Z","endsAt":"2026-12-21T19:00:00.000Z","timezone":"America/Los_Angeles"}]}
        """
        let state = try VamoJSON.decoder().decode(MyPageState.self, from: Data(json.utf8))
        #expect(state.showCredentials && !state.showUpcoming && state.hiddenSessionIds == ["ses_9"])
        #expect(state.upcoming.count == 2 && state.upcoming[0].hidden && !state.upcoming[1].hidden)
        #expect(state.visibleUpcoming.map { $0.id } == ["ses_10"])
        #expect(!state.upcoming[0].subtitle.isEmpty)
    }

    @Test func credentialsShowOnlyWhenOnAndPresentAndUpcomingHidesWhenOff() {
        #expect(MyPageEdit.appliesCredentials(showCredentials: true, count: 1))
        #expect(!MyPageEdit.appliesCredentials(showCredentials: false, count: 1))
        #expect(!MyPageEdit.appliesCredentials(showCredentials: true, count: 0))
        let items = [Self.session(id: "a", hidden: false), Self.session(id: "b", hidden: true)]
        #expect(MyPageEdit.appliesUpcoming(showUpcoming: true, sessions: items).map { $0.id } == ["a"])
        #expect(MyPageEdit.appliesUpcoming(showUpcoming: false, sessions: items).isEmpty)
    }

    @Test func upcomingTreatsAnyPastStartAsADataProblem() {
        let past = Self.session(id: "old", hidden: false, start: Date(timeIntervalSinceNow: -7200))
        let future = Self.session(id: "new", hidden: false)
        #expect(!MyPageEdit.upcomingExcludesPast([past, future]))
        #expect(MyPageEdit.upcomingExcludesPast([future]))
    }

    @Test func settingsWithoutTheNewKeysStillDecodeAsTodayShown() throws {
        let json = #"{"id":"pr_1","slug":"alex","displayName":"Alex","offersCoaching":true,"offersHitting":false,"headline":null,"bio":null,"homeArea":null,"timezone":"America/Los_Angeles","ratePrivateCents":null,"rateSemiPrivateCents":null,"rateGroupCents":null,"rateHittingCents":null,"cancelWindowHours":24,"lateCancelFeePct":100,"noShowFeePct":100,"listed":true,"chargesEnabled":false,"payoutsEnabled":false,"stripeAccountId":null,"safetyStatus":"none","payHow":{"venmoHandle":null,"venmoQr":null,"zelleQr":null,"zelleContact":null,"methodChoices":[]},"weeklyCardText":null,"defaultStart":null}"#
        let settings = try VamoJSON.decoder().decode(ProviderSettings.self, from: Data(json.utf8))
        #expect(settings.showCredentials == nil && settings.showUpcoming == nil)
        #expect(settings.roleLabel == nil, "the role label tolerates backends that do not send it yet")
    }

    @Test func editCopyMatchesTheMockWording() {
        #expect(MyPageEditCopy.title == "Edit your page" && MyPageEditCopy.autosaved == "Changes save automatically.")
        #expect(MyPageEditCopy.upcoming == "Upcoming · open spots" && MyPageEditCopy.sectionOff == "Off: not shown on your page.")
        #expect(MyPageEditCopy.hiddenNote == "Hidden from your page. It stays on the calendar.")
        #expect(MyPageEditCopy.hide == "Hide" && MyPageEditCopy.removed == "Removed.")
        #expect(MyPageEditCopy.show == "Show" && MyPageEditCopy.shownNote == "Shown on your page.")
    }

    @Test func editRouteRoundTripsOnItsOwnPath() {
        #expect(AppLink.parse("/me/my-page/edit") == .myPageEdit)
        #expect(AppLink.myPageEdit.path == "/me/my-page/edit")
        #expect(AppLink.parse("/me/public-page") == .publicEdit)
    }

    @Test func eventHideFieldsEncodeSparselyAndDecodeWithEmptyDefaults() throws {
        let hide = try JSONSerialization.jsonObject(with: JSONEncoder().encode(MyPageUpdateInput(hideEventId: "ev_1")), options: [.fragmentsAllowed]) as? [String: Any]
        #expect(hide?.count == 1 && hide?["hideEventId"] as? String == "ev_1")
        let unhide = try JSONSerialization.jsonObject(with: JSONEncoder().encode(MyPageUpdateInput(unhideEventId: "ev_1")), options: [.fragmentsAllowed]) as? [String: Any]
        #expect(unhide?.count == 1 && unhide?["unhideEventId"] as? String == "ev_1")
        let state = try VamoJSON.decoder().decode(MyPageState.self, from: Data(#"{"showCredentials":true,"showUpcoming":true,"hiddenSessionIds":[],"upcoming":[]}"#.utf8))
        #expect(state.hiddenEventIds.isEmpty)
        #expect(state.hiddenOfferingIds.isEmpty)
    }

    @Test func offeringHideFieldsEncodeSparsely() throws {
        let hide = try JSONSerialization.jsonObject(with: JSONEncoder().encode(MyPageUpdateInput(hideOfferingId: "off_1")), options: [.fragmentsAllowed]) as? [String: Any]
        #expect(hide?.count == 1 && hide?["hideOfferingId"] as? String == "off_1")
        let unhide = try JSONSerialization.jsonObject(with: JSONEncoder().encode(MyPageUpdateInput(unhideOfferingId: "off_1")), options: [.fragmentsAllowed]) as? [String: Any]
        #expect(unhide?.count == 1 && unhide?["unhideOfferingId"] as? String == "off_1")
    }

    @Test func groupedSessionsMirrorThePageOneRowPerOffering() {
        let zone = "America/Los_Angeles"
        func day(_ h: Int) -> Date { Date(timeIntervalSince1970: 1795981200 + Double(h * 3600)) }
        let items = [
            MyPageSession(id: "a", title: "Group", startsAt: day(0), endsAt: day(1), timezone: zone, hidden: false, offeringId: "off_1", kind: "group", capacity: 10, seatsTaken: 9, priceCents: 4500),
            MyPageSession(id: "b", title: "Group", startsAt: day(24), endsAt: day(25), timezone: zone, hidden: false, offeringId: "off_1", kind: "group", capacity: 10, seatsTaken: 9, priceCents: 4500),
            MyPageSession(id: "c", title: "Solo", startsAt: day(0), endsAt: day(1), timezone: zone, hidden: false, offeringId: nil, kind: "private", capacity: 1, seatsTaken: 0, priceCents: 9000),
        ]
        let groups = MyPageSeries.groupedSessions(items)
        #expect(groups.count == 1 && groups[0].key == "off_1" && groups[0].sessionIds == ["a", "b"])
        #expect(groups[0].spots == "1 spot left" && groups[0].priceCents == 4500 && groups[0].manageId == "a")
    }
}
