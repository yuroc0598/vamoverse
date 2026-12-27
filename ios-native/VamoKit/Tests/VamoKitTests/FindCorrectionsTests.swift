import Foundation
import Testing
@testable import VamoKit

struct FindCorrectionsTests {
    private static func parse<T: Decodable>(_ type: T.Type, _ json: String) -> T {
        try! VamoJSON.decoder().decode(type, from: Data(json.utf8))
    }

    private static func card(kind: String = "session", lessonKind: String? = nil, title: String = "Title", provider: String = "Coach Sam", when: String = "Tue, Dec 8 · 4 PM", range: String? = nil, level: String? = nil,
                             spots: String? = nil, price: String = "$40", type: String? = "Group lesson", needsOk: String? = nil, kidsOnly: Bool = false, availability: String? = nil, occurrence: String?? = .none, target: String = #"{"kind":"session","id":"ses_1"}"#) -> FindSessionCard {
        func q(_ value: String?) -> String { value.map { "\"\($0)\"" } ?? "null" }
        return parse(FindSessionCard.self, """
        {"kind":"\(kind)","sessionId":null,"eventId":null,"title":"\(title)","providerName":"\(provider)","whenText":"\(when)","levelText":\(q(level)),"kidsOnly":\(kidsOnly),"spotsText":\(q(spots)),
         "priceText":"\(price)","needsOk":\(q(needsOk)),"link":"/s/ses_1","lessonKind":\(q(lessonKind)),"typeText":\(q(type)),"rangeText":\(q(range)),"availability":\(q(availability)),\(occurrence.map { "\"occurrenceText\":\(q($0)),"} ?? "")"target":\(target)}
        """)
    }

    @Test func anOpenPrivateOrHittingSlotLeadsWithTheHostThenTypeAndSizeThenAvailableDateRangeAndPrice() {
        let lines = FindCardText.lines(Self.card(lessonKind: "private", title: "Private lesson", provider: "Alex Rivera", when: "Fri, Dec 4 · 5 PM", range: "Fri, Dec 4 · 5–6 PM", spots: "1 spot left",
                                                 price: "$80", type: "Private lesson · 1 player", availability: "open"))
        #expect(lines.title == "Alex Rivera" && lines.type == "Private lesson · 1 player" && lines.facts == "Fri, Dec 4 · 5–6 PM · $80" && lines.extra == nil)
        let hitting = FindCardText.lines(Self.card(lessonKind: "hitting", provider: "Pat Lee", range: "Sat, Dec 5 · 9–10 AM", price: "$50", type: "Paid hitting · 1 player", availability: "open"))
        #expect(hitting.title == "Pat Lee" && hitting.facts == "Sat, Dec 5 · 9–10 AM · $50")
    }

    @Test func aFullSlotIsNeverPresentedAsAvailableAndKeepsItsKnownPrice() {
        let lines = FindCardText.lines(Self.card(lessonKind: "private", provider: "Alex Rivera", range: "Fri, Dec 4 · 5–6 PM", spots: "Full · waitlist", price: "$80", type: "Private lesson · 1 player", availability: "waitlist"))
        #expect(lines.facts == "Fri, Dec 4 · 5–6 PM · $80" && !lines.facts.contains("Available"))
    }

    @Test func aGroupOrCampKeepsItsTitleThenTypeAndSizeThenWhenAndLevelThenHostSpotsAndPrice() {
        let group = FindCardText.lines(Self.card(lessonKind: "group", title: "Tuesday clinic", level: "NTRP 3.0–3.5", spots: "3 spots left", price: "$40", type: "Group lesson · weekly · up to 8 players", availability: "open"))
        #expect(group.title == "Tuesday clinic" && group.type == "Group lesson · weekly · up to 8 players" && group.facts == "Tue, Dec 8 · 4 PM · NTRP 3.0–3.5" && group.extra == "Coach Sam · $40")
        let full = FindCardText.lines(Self.card(lessonKind: "group", title: "Tuesday clinic", spots: "Full · waitlist", price: "$40", availability: "waitlist"))
        #expect(full.extra == "Coach Sam · $40" && !(full.extra ?? "").contains("Available"))
        let camp = FindCardText.lines(Self.card(kind: "camp", title: "Winter camp", when: "Dec 21–23", spots: "12 spots left", price: "from $200", type: "Camp · 3 days", kidsOnly: true, availability: "open", target: #"{"kind":"event","id":"evt_1"}"#))
        #expect(camp.title == "Winter camp" && camp.type == "Camp · 3 days" && camp.facts == "Dec 21–23" && camp.extra == "Coach Sam · from $200" && camp.kidsOnly)
    }

    @Test func theDateFallsBackToTheWhenTextAndMissingPartsAreOmittedNotInvented() {
        let blank = FindCardText.lines(Self.card(lessonKind: "group", range: "", price: "", type: nil))
        #expect(blank.facts == "Tue, Dec 8 · 4 PM" && blank.extra == "Coach Sam" && blank.type == "Group lesson")
        let none = FindCardText.lines(Self.card(lessonKind: nil, provider: "", price: "", type: nil))
        #expect(none.type == nil && none.extra == nil && none.needsOk == nil)
        #expect(FindCardText.lines(Self.card(needsOk: "Needs a ball machine")).needsOk == "Needs a ball machine")
    }

    @Test func theOccurrenceTextIsShownVerbatimInTheAvailableDatePriceLineAndNeverReformatted() {
        let cases = ["Sat, Dec 5 · 7–8 AM", "Sat, Dec 5 · 6:30–8 PM", "Sat, Dec 5 · 9–10:30 AM", "Sat, Dec 5 · 7:30–8:30 AM", "Sat, Dec 5 · 11 AM–12 PM", "Sat, Dec 5 · 11:30 AM–12:30 PM",
                     "Sat, Dec 5 · 11 AM–1 PM", "Sat, Dec 5 · 12–1 PM", "Sat, Dec 5 · 11:30 PM – Sun, Dec 6 · 12:30 AM", "Sat, Dec 5 · 9 AM – Mon, Dec 7 · 12 PM", "Sat, Dec 5 · 7–8 PM",
                     "Sun, Nov 1 · 1:30 AM GMT\u{2212}7 – 1:30 AM GMT\u{2212}8", "Sun, Nov 1 · 2:30–3:30 AM", "Sun, Mar 14 · 1:30–3:30 AM", "Sat, Dec 5 · 7 AM", "  Sat, Dec 5 · 7–8 AM  "]
        for text in cases {
            let slot = FindCardText.lines(Self.card(lessonKind: "private", provider: "Alex Rivera", range: "Sat, Dec 5 · 7:00 AM – 8:00 AM", price: "$60", type: "Private lesson · 1 player", availability: "open", occurrence: .some(text)))
            #expect(slot.facts == "\(text) · $60", "\(text)")
            let full = FindCardText.lines(Self.card(lessonKind: "hitting", provider: "Pat Lee", range: "Sat, Dec 5 · 7:00 AM – 8:00 AM", spots: "Full · waitlist", price: "$60", availability: "waitlist", occurrence: .some(text)))
            #expect(full.facts == "\(text) · $60" && !full.facts.contains("7:00 AM"), "\(text)")
        }
    }

    @Test func theServersSampleSlotAndCampCardsDecodeAndRenderTheirOccurrenceTextAndDateTextVerbatim() {
        let slot = Self.parse(FindSessionCard.self, """
        {"kind":"session","sessionId":"ses_1","eventId":null,"title":"Private lesson","providerName":"Alex Rivera","whenText":"Sat, Dec 5 · 7 AM","levelText":null,"kidsOnly":false,"spotsText":"1 spot left","priceText":"$60","needsOk":null,
         "link":"/s/ses_1","lessonKind":"private","typeText":"Private lesson · 1 player","timezone":"America/Los_Angeles","rangeText":"Sat, Dec 5 · 7:00 AM – 8:00 AM","occurrenceText":"Sat, Dec 5 · 7–8 AM","availability":"open",
         "target":{"kind":"session","id":"ses_1"}}
        """)
        #expect(slot.occurrenceText == "Sat, Dec 5 · 7–8 AM" && FindCardText.lines(slot).facts == "Sat, Dec 5 · 7–8 AM · $60" && FindCardText.lines(slot).title == "Alex Rivera")
        let camp = Self.parse(FindSessionCard.self, """
        {"kind":"camp","sessionId":null,"eventId":"evt_1","title":"Winter camp","providerName":"Coach Sam","whenText":"Dec 21–23","levelText":null,"kidsOnly":true,"spotsText":"12 spots left","priceText":"from $200","needsOk":null,
         "link":"/e/evt_1","lessonKind":null,"typeText":"Camp · 3 days","timezone":"America/Los_Angeles","rangeText":"Dec 21–23","occurrenceText":null,"availability":"open","dayCount":3,"target":{"kind":"event","id":"evt_1"}}
        """)
        #expect(camp.occurrenceText == nil && FindCardText.lines(camp).facts == "Dec 21–23" && FindCardText.lines(camp).extra == "Coach Sam · from $200")
    }

    @Test func aGroupOccurrenceUsesTheSameFieldInItsDateSlotAndKeepsLevelHostSpotsAndPrice() {
        let lines = FindCardText.lines(Self.card(lessonKind: "group", title: "Tuesday clinic", range: "Tue, Dec 8 · 4:00 PM – 5:00 PM", level: "NTRP 3.0–3.5", spots: "3 spots left", price: "$40", type: "Group lesson · weekly · up to 8 players",
                                                 availability: "open", occurrence: .some("Tue, Dec 8 · 4–5 PM")))
        #expect(lines.facts == "Tue, Dec 8 · 4–5 PM · NTRP 3.0–3.5" && lines.extra == "Coach Sam · $40" && lines.title == "Tuesday clinic")
    }

    @Test func aMissingNullBlankOrMalformedOccurrenceTextFallsBackToTheRangeThenTheWhenText() {
        func facts(_ occurrence: String??, range: String? = "Sat, Dec 5 · 7:00 AM – 8:00 AM") -> String {
            FindCardText.lines(Self.card(lessonKind: "private", provider: "Alex", when: "Sat, Dec 5 · 7 AM", range: range, price: "$60", availability: "open", occurrence: occurrence)).facts
        }
        #expect(facts(.none) == "Sat, Dec 5 · 7:00 AM – 8:00 AM · $60")
        #expect(facts(.some(nil)) == "Sat, Dec 5 · 7:00 AM – 8:00 AM · $60")
        #expect(facts(.some("")) == "Sat, Dec 5 · 7:00 AM – 8:00 AM · $60")
        #expect(facts(.some("   ")) == "Sat, Dec 5 · 7:00 AM – 8:00 AM · $60")
        #expect(facts(.none, range: nil) == "Sat, Dec 5 · 7 AM · $60")
        #expect(facts(.some(nil), range: "") == "Sat, Dec 5 · 7 AM · $60")
        let wrongType = Self.parse(FindSessionCard.self, """
        {"kind":"session","title":"T","providerName":"A","whenText":"Sat, Dec 5 · 7 AM","kidsOnly":false,"priceText":"$60","link":"/s/ses_1","occurrenceText":7,"target":{"kind":"session","id":"ses_1"}}
        """)
        #expect(wrongType.occurrenceText == nil && FindCardText.whenText(wrongType) == "Sat, Dec 5 · 7 AM")
    }

    @Test func campsAndTournamentsWithoutAnEndKeepTheirOwnDateText() {
        let camp = FindCardText.lines(Self.card(kind: "camp", title: "Winter camp", when: "Dec 21–23", spots: "12 spots left", price: "from $200", type: "Camp · 3 days", availability: "open", occurrence: .some(nil),
                                                target: #"{"kind":"event","id":"evt_1"}"#))
        #expect(camp.facts == "Dec 21–23" && camp.extra == "Coach Sam · from $200")
    }

    @Test func sessionRowsOpenOnlyASafeExplicitTargetAndFailClosedOtherwise() {
        #expect(FindRoute.session(Self.card()) == .sessionFromFind(id: "ses_1"))
        #expect(FindRoute.session(Self.card(kind: "camp", target: #"{"kind":"event","id":"evt_9"}"#)) == .event(id: "evt_9"))
        for bad in [#"{"kind":"session","id":"a/b"}"#, #"{"kind":"session","id":""}"#, #"{"kind":"provider","id":"x"}"#, #"{"kind":"session","id":"a b"}"#] { #expect(FindRoute.session(Self.card(target: bad)) == nil, "\(bad)") }
    }

    private static func player(_ target: String?) -> FindPlayerResult {
        let extra = target.map { ",\"target\":\($0)" } ?? ""
        return parse(FindPlayerResult.self, #"{"userId":"usr_2","name":"Maya Chen","username":"maya","photoUrl":null,"role":"player","roleLabel":"Player","city":null,"ratingText":"NTRP 3.5","connection":null,"kids":[]"# + extra + "}")
    }

    @Test func anAdultOpensItsProfileAndAProviderItsPageOnlyWhenTheTargetIsExplicitSafeAndConsistent() {
        #expect(PlayersText.route(Self.player(#"{"kind":"adult","slug":null,"userId":"usr_2","href":"/players/usr_2"}"#)) == .player(userId: "usr_2"))
        #expect(PlayersText.route(Self.player(#"{"kind":"provider","slug":"alex-rivera","userId":"usr_1","href":"/p/alex-rivera"}"#)) == .provider(slug: "alex-rivera"))
        let refused = [nil, "null", "42", #"{"kind":"adult"}"#, #"{"kind":"adult","slug":null,"userId":"usr_2","href":"/people/usr_2"}"#, #"{"kind":"adult","slug":null,"userId":"usr_2","href":"/players/usr_3"}"#,
                       #"{"kind":"adult","slug":null,"userId":"a/b","href":"/players/a/b"}"#, #"{"kind":"adult","slug":null,"userId":null,"href":"/players/usr_2"}"#,
                       #"{"kind":"provider","slug":"Alex","userId":"u","href":"/p/Alex"}"#, #"{"kind":"provider","slug":null,"userId":"u","href":"/p/x"}"#, #"{"kind":"provider","slug":"alex","userId":"u","href":"/p/other"}"#,
                       #"{"kind":"student","slug":null,"userId":"usr_2","href":"/people/pl_2"}"#, #"{"kind":"adult","slug":null,"userId":"usr_2","href":"https://evil.example/players/usr_2"}"#]
        for target in refused { #expect(PlayersText.route(Self.player(target)) == nil, "\(target ?? "absent")") }
    }

    @Test func aPlayersResultCarriesNoChildContactRelationshipOrIdentifierFieldsBeyondTheDisplayAndTarget() {
        let names = Set(Mirror(reflecting: Self.player(nil)).children.compactMap(\.label))
        #expect(names == Set(["userId", "playerId", "name", "username", "photoUrl", "role", "roleLabel", "city", "ratingText", "isStudent", "target", "area", "ntrp", "utr"]))
        let profile = Self.parse(PlayerProfile.self, #"{"userId":"usr_2","playerId":"pl_2","name":"Maya","username":"maya","photoUrl":null,"role":"player","roleLabel":"Player","city":"Fremont","ratingText":"NTRP 3.5","connection":"connected","can":{"add":true,"message":true,"book":true},"kids":[{"name":"Kid"}],"children":[{"playerId":"pl_9","name":"Kid","photoUrl":null}],"target":{"kind":"adult","slug":null,"userId":"usr_2","href":"/players/usr_2"}}"#)
        #expect(Set(Mirror(reflecting: profile).children.compactMap(\.label)) == ["userId", "name", "username", "photoUrl", "roleLabel", "city", "ratingText", "target", "aboutMe", "connection", "blocked", "follow", "followCounts", "invite", "children"])
        #expect(profile.children?.map(\.playerId) == ["pl_9"])
    }

    @Test func theSubtitleIsRoleRatingCityAndHandleInThatOrderOmittingWhatIsMissing() {
        #expect(PlayersText.line(roleLabel: "Coach · Paid hitting", rating: "NTRP 4.5", city: "Fremont", username: "alex") == "Coach · Paid hitting · NTRP 4.5 · Fremont · @alex")
        #expect(PlayersText.line(roleLabel: "Player", rating: nil, city: nil, username: "maya") == "Player · @maya")
        #expect(PlayersText.line(roleLabel: "Player", rating: "", city: "Oakland", username: "") == "Player · Oakland")
    }

    @Test func theProfileReadSendsOnlyTheUserIdAndShowsOnlyDisplayFactsWithOneUnavailableMessageForEveryRefusal() throws {
        let body = try JSONSerialization.jsonObject(with: JSONEncoder().encode(PlayerProfileInput(userId: "usr_2"))) as? [String: Any]
        #expect(body?.count == 1 && body?["userId"] as? String == "usr_2")
        #expect(Call<PlayerProfileInput, PlayerProfile>.getPerson.operation.name == "getPerson")
        let profile = PlayerProfile(userId: "usr_2", name: "Maya Chen", username: "maya", photoUrl: nil, roleLabel: "Player", city: "Fremont", ratingText: "NTRP 3.5", target: nil)
        #expect(PlayerProfileText.line(profile) == "Player · NTRP 3.5 · Fremont · @maya")
        #expect(PlayerProfileText.unavailable == "This person isn’t available.")
        for error in [APIError(code: "not_found", message: "Person not found.", status: 404), APIError(code: "not_found", message: "Anything", status: 404), APIError(code: "other", message: "x", status: 404)] {
            #expect(PlayerProfileText.message(error) == "This person isn’t available.")
        }
        #expect(PlayerProfileText.message(APIError(code: "rate_limited", message: "Slow down", status: 429)) == "Something went wrong.")
        #expect(PlayerProfileText.message(APIError(code: "server", message: "Boom", status: 500)) == "Something went wrong.")
    }

    @Test func aProviderTargetOnTheProfileForwardsToTheProviderPageAndAnAdultDoesNot() {
        let provider = PlayerProfile(userId: "u", name: "A", username: "a", photoUrl: nil, roleLabel: "Coach", city: nil, ratingText: nil, target: PlayerTarget(kind: "provider", slug: "alex-rivera", userId: "u", href: "/p/alex-rivera"))
        #expect(provider.providerSlug == "alex-rivera")
        let adult = PlayerProfile(userId: "u", name: "A", username: "a", photoUrl: nil, roleLabel: "Player", city: nil, ratingText: nil, target: PlayerTarget(kind: "adult", slug: nil, userId: "u", href: "/players/u"))
        #expect(adult.providerSlug == nil)
        let inconsistent = PlayerProfile(userId: "u", name: "A", username: "a", photoUrl: nil, roleLabel: "Coach", city: nil, ratingText: nil, target: PlayerTarget(kind: "provider", slug: "alex", userId: "u", href: "/p/other"))
        #expect(inconsistent.providerSlug == nil)
    }

    @Test func thePlayerRouteParsesFromTheCatalogRoundTripsAndNeverCapturesAnUnsafeId() {
        #expect(AppLink.parse("/players/usr_2") == .player(userId: "usr_2") && AppLink.player(userId: "usr_2").path == "/players/usr_2")
        #expect(AppLink.parse(AppLink.player(userId: "usr_9").path) == .player(userId: "usr_9"))
        #expect(AppLink.parse("/players/a%20b") == .web(path: "/players/a%20b"))
        #expect(AppLink.parse("/p/alex-rivera") == .provider(slug: "alex-rivera") && AppLink.parse("/people/pl_1") != .player(userId: "pl_1"))
        #expect(AppLink.parse("/players") != .player(userId: "players"))
    }

    @Test func theSafeIdAndSlugRulesMatchTheWebBoundary() {
        for good in ["usr_1", "a-b_C9", "x", String(repeating: "a", count: 80)] { #expect(FindSafe.isID(good), "\(good)") }
        for bad in ["", "a b", "a/b", "é", "a.b", String(repeating: "a", count: 81)] { #expect(!FindSafe.isID(bad), "\(bad)") }
        for good in ["alex-rivera", "a", "9lives", String(repeating: "a", count: 80)] { #expect(FindSafe.isSlug(good), "\(good)") }
        for bad in ["", "Alex", "-x", "x_y", "a b", String(repeating: "a", count: 81)] { #expect(!FindSafe.isSlug(bad), "\(bad)") }
    }
}
