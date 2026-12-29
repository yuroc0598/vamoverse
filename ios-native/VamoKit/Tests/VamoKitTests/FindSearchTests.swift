import Foundation
import Testing
@testable import VamoKit

struct FindSearchTests {
    private static func object<T: Encodable>(_ value: T) throws -> [String: Any] {
        let data = try JSONEncoder().encode(value)
        return try #require(try JSONSerialization.jsonObject(with: data) as? [String: Any])
    }

    private static func decode<T: Decodable>(_ type: T.Type, _ json: String) throws -> T {
        try JSONDecoder().decode(type, from: Data(json.utf8))
    }

    private static let noah = FindChild(id: "pl_noah", firstName: "Noah")
    private static let leo = FindChild(id: "pl_leo", firstName: "Leo")
    private static let parent = FindViewer(children: [noah, leo])
    private static let adult = FindViewer(children: [])

    private static func parse<T: Decodable>(_ type: T.Type, _ json: String) -> T {
        try! JSONDecoder().decode(type, from: Data(json.utf8))
    }

    private static func card(_ extra: String = "", kind: String = "session") -> FindSessionCard {
        parse(FindSessionCard.self, """
        {"kind":"\(kind)","sessionId":"ses_1","eventId":null,"title":"Private lesson","providerName":"Alex Rivera","whenText":"Sat, Dec 12, 9:00 AM",
         "kidsOnly":false,"spotsText":"1 spot left","priceText":"$90","needsOk":null,"link":"/s/ses_1"\(extra)}
        """)
    }

    @Test func whatChipsMapToTheServerKindsInTheFrozenOrder() {
        #expect(FindWhat.allCases.map(\.label) == ["All", "Private", "Group", "Paid hitting", "Camps", "Tournaments"])
        #expect(FindWhat.allCases.map(\.apiValues) == [nil, ["private"], ["group", "semi_private"], ["hitting"], ["camp"], ["tournament"]])
        #expect(FindWhat.primary.map(\.label) == ["All", "Private", "Group", "Paid hitting"] && FindWhat.overflow.map(\.label) == ["Camps", "Tournaments"] && FindWhat.moreLabel == "More")
        #expect(FindWhat.allCases.map(\.isOverflow) == [false, false, false, false, true, true])
    }

    @Test func aSearchLongerThanTheServersEightyCharacterLimitIsCutNotRejected() {
        let long = String(repeating: "a", count: 90)
        #expect(FindFilters().input(query: "  \(long)  ", viewer: Self.adult).q?.count == 80)
        #expect(PlayersFilters().input(query: long).query.count == 80)
        #expect(FindFilters().input(query: String(repeating: "b", count: 80), viewer: Self.adult).q?.count == 80 && FindSearchInput.maxQueryLength == 80)
    }

    @Test func personCardsShowOnlyForAllPrivateAndPaidHitting() {
        #expect(FindWhat.allCases.map(\.showsPeople) == [true, true, false, true, false, false])
    }

    @Test func anAdultWithNoChildrenSearchesTheirOwnFitWithAllLevelsByDefault() {
        let filters = FindFilters()
        let input = filters.input(query: "", viewer: Self.adult)
        #expect(input == FindSearchInput(what: nil, forPlayer: .selfFit, matchLevel: false))
        #expect(filters.levelLabel(Self.adult) == "My level")
        var mine = FindFilters()
        mine.anyLevel = false
        #expect(mine.input(query: "", viewer: Self.adult).matchLevel == true)
    }

    @Test func everyFilterAxisIsSentExactlyAndAudienceOnlyForAnAdultViewer() {
        var filters = FindFilters()
        filters.what = .group
        filters.dates = FindDateRange(from: "2026-12-12", to: "2026-12-14")
        filters.times = FindTimeRange(from: 900, to: 1020)
        filters.setPrice(low: 20, high: 90)
        filters.toggleAudience(.kids)
        let input = filters.input(query: "  Fremont  ", viewer: Self.adult)
        #expect(input.what == ["group", "semi_private"] && input.dateFrom == "2026-12-12" && input.dateTo == "2026-12-14" && input.timeFromMinutes == 900 && input.timeToMinutes == 1020)
        #expect(input.minPriceCents == 2000 && input.maxPriceCents == 9000)
        #expect(input.q == "Fremont" && input.audience == "kids" && !input.matchLevel)
        filters.toggleAudience(.kids)
        #expect(filters.input(query: "", viewer: Self.adult).audience == nil)
        filters.toggleAudience(.adults)
        #expect(filters.input(query: "", viewer: Self.parent).audience == nil)
    }

    @Test func aGuardianBrowsesWithNoSelectedPlayerAndNoLevelUntilAChildIsChosen() {
        var filters = FindFilters()
        let none = filters.input(query: "", viewer: Self.parent)
        #expect(none.forPlayer == .browse && none.matchLevel == false)
        #expect(filters.levelLabel(Self.parent) == nil && filters.activeChild(Self.parent) == nil)
        filters.toggleChild("pl_noah")
        let noah = filters.input(query: "", viewer: Self.parent)
        #expect(noah.forPlayer == .player("pl_noah") && noah.matchLevel)
        #expect(filters.levelLabel(Self.parent) == "Noah’s level")
        filters.anyLevel = true
        #expect(filters.input(query: "", viewer: Self.parent).matchLevel == false)
        filters.toggleChild("pl_leo")
        #expect(filters.anyLevel == false && filters.input(query: "", viewer: Self.parent).forPlayer == .player("pl_leo"))
        filters.toggleChild("pl_leo")
        #expect(filters.input(query: "", viewer: Self.parent).forPlayer == .player("pl_leo"))
    }

    @Test func aChildThatIsNoLongerAuthorizedIsNeverSent() {
        var filters = FindFilters()
        filters.toggleChild("pl_removed")
        let input = filters.input(query: "", viewer: Self.parent)
        #expect(input.forPlayer == .browse && input.matchLevel == false)
        #expect(filters.levelLabel(Self.parent) == nil)
    }

    @Test func whoAlwaysKeepsSomeonePickedWithMeFirstForAGuardian() {
        var filters = FindFilters()
        filters.startPicked(Self.parent)
        #expect(filters.forSelf && filters.childId == nil && filters.anyLevel)
        #expect(filters.input(query: "", viewer: Self.parent).forPlayer == .selfFit)
        filters.toggleSelf()
        #expect(filters.forSelf)
        filters.toggleChild("pl_noah")
        #expect(filters.childId == "pl_noah" && !filters.forSelf && !filters.anyLevel)
        filters.toggleChild("pl_noah")
        #expect(filters.childId == "pl_noah")
        filters.toggleSelf()
        #expect(filters.forSelf && filters.childId == nil && filters.anyLevel)
        var solo = FindFilters()
        solo.startPicked(Self.adult)
        #expect(!solo.forSelf && solo.childId == nil)
    }

    @Test func narrowingOnlyCountsWhenALevelIsPicked() {
        #expect(FindFilters().hasFilters == false)
        var mine = FindFilters()
        mine.anyLevel = false
        #expect(mine.hasFilters)
    }

    @Test func ratingsPreferUtrShowNtrpWithOneDecimalAndBeginnerAtOnePointFive() {
        #expect(FindRatingBasis(ntrp: 3.5, utr: 4.5).preferred == FindRating(scale: "utr", value: 4.5))
        #expect(FindRatingBasis(ntrp: 3.5, utrDoubles: 5.5).preferred == FindRating(scale: "utr", value: 5.5))
        #expect(FindRatingBasis(ntrp: 3.5, wtn: 24).preferred == FindRating(scale: "ntrp", value: 3.5))
        #expect(FindRatingBasis(wtn: 24.5).preferred?.display == "WTN 24.5")
        #expect(FindRatingBasis(ntrp: 3.5).preferred?.display == "NTRP 3.5")
        #expect(FindRatingBasis(ntrp: 3.0).preferred?.display == "NTRP 3.0")
        #expect(FindRatingBasis(ntrp: 1.5).preferred?.display == "Beginner")
        #expect(FindRatingBasis(utr: 4).preferred?.display == "UTR 4")
        #expect(FindRatingBasis(utr: 10.5).preferred?.display == "UTR 10.5")
        #expect(FindRatingBasis().preferred == nil)
    }

    @Test func myLevelSendsThePairOnlyWhenTheBasisIsNotYourselfWithARating() throws {        let viewer = FindViewer(children: [FindChild(id: "pl_noah", firstName: "Noah", basis: FindRatingBasis(utr: 4.5))], selfBasis: FindRatingBasis(ntrp: 3.5))
        var mine = PlayersFilters()
        mine.level = .mine
        mine.myLevel = .selfRating
        let selfSent = try Self.object(mine.input(query: "", viewer: viewer))
        #expect(selfSent["level"] as? String == "mine" && selfSent["levelScale"] == nil && selfSent["levelValue"] == nil)
        mine.myLevel = .child("pl_noah")
        let noahSent = try Self.object(mine.input(query: "", viewer: viewer))
        #expect(noahSent["levelScale"] as? String == "utr" && noahSent["levelValue"] as? Double == 4.5)
        mine.myLevel = .pick(scale: "ntrp", value: 1.5)
        let pickSent = try Self.object(mine.input(query: "", viewer: viewer))
        #expect(pickSent["levelScale"] as? String == "ntrp" && pickSent["levelValue"] as? Double == 1.5)
        mine.level = .any
        #expect(try Self.object(mine.input(query: "", viewer: viewer))["level"] == nil)
    }

    @Test func thePeopleAnswerEchoesTheBasisTheServerMatchedOn() throws {
        let result = try Self.decode(PlayersSearchResult.self, #"{"results":[],"levelBasis":{"scale":"utr","value":6.2}}"#)
        #expect(result.levelBasis == FindLevelBasis(scale: "utr", value: 6.2))
        #expect(FindRating(scale: "utr", value: 6.2).display == "UTR 6.2")
        let silent = try Self.decode(PlayersSearchResult.self, #"{"results":[]}"#)
        #expect(silent.levelBasis == nil)
    }

    @Test func theWaitlistPositionBeatsBookedAndNamesTheWaitingChild() {
        let wait = Self.card(#","waitlistPosition":2"#)
        #expect(FindCardText.status(wait) == "On the waitlist · #2")
        #expect(FindCardText.status(wait, forChild: "Noah") == "On the waitlist · Noah #2")
        let both = Self.card(#","booked":true,"enrolled":[{"playerId":"pl_dave","name":"Dave Kim"}],"waitlistPosition":2"#)
        #expect(FindCardText.status(both) == "On the waitlist · #2")
    }

    @Test func aSpotThatOpenedNamesWhomItIsHeldForAndEachOfThemOnce() {
        let mine = Self.card(#","offeredPlayers":[{"playerId":"pl_dave","name":"Dave Kim","bookingId":"bkg_1","heldUntil":"2026-12-05T17:00:00.000Z"}]"#)
        #expect(FindCardText.offeredStatus(mine, selfPlayerId: "pl_dave") == "A spot opened for you")
        let children = Self.card(#","offeredPlayers":[{"playerId":"pl_noah","name":"Noah Kim"},{"playerId":"pl_leo","name":"Leo Kim"},{"playerId":"pl_noah","name":"Noah Kim"}]"#)
        #expect(FindCardText.offeredStatus(children, selfPlayerId: "pl_dave") == "A spot opened for Noah and Leo")
        #expect(FindCardText.offeredStatus(Self.card(), selfPlayerId: "pl_dave") == nil)
    }

    @Test func theClassLineBeatsThePerDateLines() {
        #expect(FindCardText.whenText(Self.card(#","scheduleText":"Tue and Thu 4–5:30 PM","occurrenceText":"Sat, Dec 5","rangeText":"Dec 5 – Dec 12""#)) == "Tue and Thu 4–5:30 PM")
        #expect(FindCardText.whenText(Self.card(#","occurrenceText":"Sat, Dec 5""#)) == "Sat, Dec 5")
    }

    @Test func anOpenTimeRowOpensTheCoachsBookScreen() throws {
        let card = Self.parse(FindSessionCard.self, #"{"kind":"openTime","sessionId":null,"eventId":null,"title":"Alex Rivera","providerName":"Alex Rivera","providerSlug":"alex-rivera","whenText":"Sat, Dec 12, 9:00 AM","kidsOnly":false,"spotsText":"Available","priceText":"$90","needsOk":null,"link":"/p/alex-rivera","lessonKind":"private","startsAt":"2026-12-12T17:00:00.000Z","timezone":"America/Los_Angeles","slotToken":"eyJzbG90Ijoic2VzXzEyMyIsImV4cCI6MTc5ODAwMDAwMCwibm9uY2UiOiIxMjM0NTY3ODkwMTIzNDU2Nzg5MDEyMzQ1Njc4OTAiLCJzY29wZSI6WyJib29rIiwiY2FuY2VsIl19.SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c1a2b3c4d5e6f7g8h9i0j1k2l3m4n5o6","target":{"kind":"openTime","id":"eyJzbG90Ijoic2VzXzEyMyIsImV4cCI6MTc5ODAwMDAwMCwibm9uY2UiOiIxMjM0NTY3ODkwMTIzNDU2Nzg5MDEyMzQ1Njc4OTAiLCJzY29wZSI6WyJib29rIiwiY2FuY2VsIl19.SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c1a2b3c4d5e6f7g8h9i0j1k2l3m4n5o6"}}"#)
        #expect(FindRoute.session(card) == .openTimes(slug: "alex-rivera", date: "2026-12-12", startsAt: "2026-12-12T17:00:00.000Z", playerId: nil, role: "private"))
        #expect(FindRoute.session(card, forPlayer: "pl_noah") == .openTimes(slug: "alex-rivera", date: "2026-12-12", startsAt: "2026-12-12T17:00:00.000Z", playerId: "pl_noah", role: "private"))
        #expect(FindCardText.status(card) == "Available")
    }

    @Test func sessionAndEventTargetsStillNeedPlainIds() throws {
        let session = Self.parse(FindSessionCard.self, #"{"kind":"session","sessionId":"ses_1","eventId":null,"title":"T","providerName":"P","whenText":"W","kidsOnly":false,"booked":false,"priceText":"$0","link":"/x","target":{"kind":"session","id":"ses 1/evil"}}"#)
        #expect(FindRoute.session(session) == nil)
        let event = Self.parse(FindSessionCard.self, #"{"kind":"camp","sessionId":null,"eventId":"evt_1","title":"T","providerName":"P","whenText":"W","kidsOnly":false,"booked":false,"priceText":"$0","link":"/x","target":{"kind":"event","id":"evt.1.x"}}"#)
        #expect(FindRoute.session(event) == nil)
    }

    @Test func aRealServerOpenTimeRowRoutesToTheBookScreen() throws {
        let card = Self.parse(FindSessionCard.self, #"{"kind":"openTime","sessionId":null,"eventId":null,"slotToken":"eyJwIjoicHJvXzkyZGYyNzlkOGJhNTRhMWY4NjcwZDZlNzdiNzA0OGRjIiwiciI6InByaXZhdGUiLCJzIjoiMjAyNi0xMi0wNVQwMjowMDowMC4wMDBaIiwiZSI6IjIwMjYtMTItMDVUMDM6MDA6MDAuMDAwWiIsImMiOiJ2empia3B0RE9OTVdmZm9VVF9GNEp4IiwiJCI6ODAwMCwibSI6NjAsIngiOjE3OTgxMjIxNTY3MTR9.sMHYkd-qD4d7hae9reCop3eFL-g8TrYttgiwLomSXR8","title":"Alex Rivera","providerName":"Alex Rivera","placeText":"Main Court","whenText":"Fri, Dec 4, 6:00 PM","booked":false,"enrolled":[],"levelText":null,"kidsOnly":false,"spotsText":"Available","priceText":"$80","needsOk":null,"link":"/p/alex-rivera?date=2026-12-04&startsAt=2026-12-05T02:00:00.000Z#book","lessonKind":"private","typeText":"Private lesson · 1 player","providerSlug":"alex-rivera","providerPhotoUrl":null,"startsAt":"2026-12-05T02:00:00.000Z","endsAt":"2026-12-05T03:00:00.000Z","timezone":"America/Los_Angeles","rangeText":"Fri, Dec 4 · 6:00 PM – 7:00 PM","occurrenceText":"Fri, Dec 4 · 6–7 PM","scheduleText":null,"waitlistPosition":null,"capacity":1,"spotsLeft":1,"availability":"open","weekly":false,"recurrence":null,"dayCount":null,"amountCents":8000,"amountIsFrom":false,"target":{"kind":"openTime","id":"eyJwIjoicHJvXzkyZGYyNzlkOGJhNTRhMWY4NjcwZDZlNzdiNzA0OGRjIiwiciI6InByaXZhdGUiLCJzIjoiMjAyNi0xMi0wNVQwMjowMDowMC4wMDBaIiwiZSI6IjIwMjYtMTItMDVUMDM6MDA6MDAuMDAwWiIsImMiOiJ2empia3B0RE9OTVdmZm9VVF9GNEp4IiwiJCI6ODAwMCwibSI6NjAsIngiOjE3OTgxMjIxNTY3MTR9.sMHYkd-qD4d7hae9reCop3eFL-g8TrYttgiwLomSXR8"}}"#)
        #expect(FindRoute.session(card) == .openTimes(slug: "alex-rivera", date: "2026-12-04", startsAt: "2026-12-05T02:00:00.000Z", playerId: nil, role: "private"))
        #expect(FindCardText.status(card) == "Available")
    }

    @Test func theViewerComesFromTheManagedFamilyAndOnlyJuniorsBecomeChoices() throws {
        let family = try Self.decode([Player].self, """
        [{"id":"pl_dave","userId":"usr_dave","displayName":"Dave Kim"},
         {"id":"pl_noah","guardianUserId":"usr_dave","displayName":"Noah Kim"},
         {"id":"pl_leo","guardianUserId":"usr_dave","displayName":"Leo Kim"}]
        """)
        let viewer = FindViewer(family: family)
        #expect(viewer.children == [Self.noah, Self.leo] && viewer.isGuardian)
        #expect(FindViewer(family: [family[0]]).isGuardian == false)
    }

    @Test func theRequestOmitsWhatIsNotChosenAndEncodesThePlayerChoiceExactly() throws {
        let plain = try Self.object(FindSearchInput())
        #expect(Set(plain.keys) == ["matchLevel"] && plain["matchLevel"] as? Bool == true)
        let browse = try Self.object(FindSearchInput(forPlayer: .browse, matchLevel: false))
        #expect(browse["forPlayerId"] as? String == "none" && browse["matchLevel"] as? Bool == false)
        let exact = try Self.object(FindSearchInput(what: ["private"], forPlayer: .player("pl_1"), dateFrom: "2026-12-12", dateTo: "2026-12-13", timeFromMinutes: 0, timeToMinutes: 719, q: "club", minPriceCents: 1000, maxPriceCents: 3000, audience: "adults"))
        #expect(exact["forPlayerId"] as? String == "pl_1" && exact["what"] as? [String] == ["private"])
        #expect(exact["dateFrom"] as? String == "2026-12-12" && exact["dateTo"] as? String == "2026-12-13" && exact["timeFromMinutes"] as? Int == 0 && exact["timeToMinutes"] as? Int == 719)
        #expect(exact["q"] as? String == "club" && exact["minPriceCents"] as? Int == 1000 && exact["maxPriceCents"] as? Int == 3000 && exact["audience"] as? String == "adults")
        #expect(Set(exact.keys) == ["what", "forPlayerId", "matchLevel", "dateFrom", "dateTo", "timeFromMinutes", "timeToMinutes", "q", "minPriceCents", "maxPriceCents", "audience"])
    }

    @Test func aRealisticPayloadDecodesAndIgnoresTheCoachStripAndUnknownFields() throws {
        let result = try Self.decode(FindSearchResult.self, """
        {"level":{"forName":"Noah Kim","text":null},
         "yourCoaches":[{"providerId":"prv_1","slug":"alex","name":"Alex Rivera","photoUrl":null}],
         "people":[{"providerId":"prv_1","slug":"alex-rivera","name":"Alex Rivera","photoUrl":"/photos/alex.jpg","roleLabel":"Coach · Paid hitting","rating":"NTRP 4.5",
                    "area":"Fremont","fromText":"from $60","nextOpenText":"Next open: Sat 9:00 AM","nextOpenAt":"2026-12-12T17:00:00.000Z"}],
         "sessions":[{"kind":"session","sessionId":"ses_9","eventId":null,"title":"Junior Development","providerName":"Alex Rivera","whenText":"Tue, Dec 8, 4:30 PM",
                      "levelText":"Green ball","kidsOnly":true,"spotsText":"3 spots left","priceText":"$35","needsOk":null,"link":"/s/ses_9",
                      "lessonKind":"group","typeText":"Group lesson · weekly · up to 6 players","providerSlug":"alex-rivera","providerPhotoUrl":"/photos/alex.jpg",
                      "startsAt":"2026-12-09T00:30:00.000Z","endsAt":"2026-12-09T01:30:00.000Z","timezone":"America/Los_Angeles","rangeText":"Tue, Dec 8 · 4:30–5:30 PM",
                      "capacity":6,"spotsLeft":3,"availability":"open","weekly":true,"recurrence":"Weekly","dayCount":null,"amountCents":3500,"amountIsFrom":false,
                      "target":{"kind":"session","id":"ses_9"}},
                     {"kind":"camp","sessionId":null,"eventId":"evt_2","title":"Winter Junior Camp","providerName":"Alex Rivera","whenText":"Dec 14–16","levelText":null,
                      "kidsOnly":true,"spotsText":null,"priceText":"from $225","needsOk":"Alex will need to OK it","link":"/e/evt_2"}]}
        """)
        #expect(result.level == FindLevelNote(forName: "Noah Kim", text: nil))
        #expect(result.people.map(\.name) == ["Alex Rivera"] && result.sessions.map(\.title) == ["Junior Development", "Winter Junior Camp"])
        #expect(result.sessions[0].typeText == "Group lesson · weekly · up to 6 players" && result.sessions[0].providerPhotoUrl == "/photos/alex.jpg")
        #expect(result.sessions[1].typeText == nil && result.sessions[1].providerPhotoUrl == nil && result.sessions[1].needsOk == "Alex will need to OK it")
        #expect(result.isEmpty == false)
        #expect(Self.parse(FindSearchResult.self, #"{"level":null,"yourCoaches":[],"people":[],"sessions":[]}"#).isEmpty)
    }

    @Test func aMalformedAdditiveFieldNeverBreaksTheCardButAMalformedRequiredOneDoes() throws {
        let tolerant = Self.card(#","capacity":"six","weekly":"yes","dayCount":{},"target":5,"typeText":7,"providerPhotoUrl":false"#)
        #expect(tolerant.capacity == nil && tolerant.weekly == nil && tolerant.dayCount == nil && tolerant.target == nil)
        #expect(tolerant.typeText == nil && tolerant.providerPhotoUrl == nil && tolerant.title == "Private lesson")
        #expect(throws: DecodingError.self) { try Self.decode(FindSessionCard.self, #"{"kind":"session","title":"x"}"#) }
    }

    @Test func theTypeLineIsTheServersWordsThenTheFrozenFormatsFromRealFields() throws {
        #expect(FindCardText.typeLine(Self.card(#","typeText":"Group lesson · weekly · up to 6 players","lessonKind":"private""#)) == "Group lesson · weekly · up to 6 players")
        #expect(FindCardText.typeLine(Self.card(#","lessonKind":"private""#)) == "Private lesson · 1 player")
        #expect(FindCardText.typeLine(Self.card(#","lessonKind":"hitting""#)) == "Paid hitting · 1 player")
        #expect(FindCardText.typeLine(Self.card(#","lessonKind":"group","capacity":6,"weekly":true"#)) == "Group lesson · weekly · up to 6 players")
        #expect(FindCardText.typeLine(Self.card(#","lessonKind":"semi_private","capacity":2"#)) == "Group lesson · 2 players")
        #expect(FindCardText.typeLine(Self.card(#","lessonKind":"group","capacity":8,"weekly":false"#)) == "Group lesson · up to 8 players")
        #expect(FindCardText.typeLine(Self.card(#","lessonKind":"group""#)) == "Group lesson")
        #expect(FindCardText.typeLine(Self.card(#","lessonKind":"group","weekly":true"#)) == "Group lesson · weekly")
        #expect(FindCardText.typeLine(Self.card()) == nil)
        #expect(FindCardText.typeLine(Self.card(#","lessonKind":"mystery""#)) == nil)
        #expect(FindCardText.typeLine(Self.card(#","dayCount":3"#, kind: "camp")) == "Camp · 3 days")
        #expect(FindCardText.typeLine(Self.card(#","dayCount":1"#, kind: "camp")) == "Camp · 1 day")
        #expect(FindCardText.typeLine(Self.card("", kind: "camp")) == "Camp")
        #expect(FindCardText.typeLine(Self.card("", kind: "tournament")) == "Tournament")
    }

    @Test func theRowLinesUseOnlyRealFieldsAndSkipMissingOnes() throws {
        let full = Self.card(#","levelText":"NTRP 3.0–4.0","rangeText":"Sat, Dec 12 · 9–10 AM""#)
        #expect(FindCardText.whenLine(full) == "Sat, Dec 12 · 9–10 AM · NTRP 3.0–4.0")
        #expect(FindCardText.detailLine(full) == "Alex Rivera · 1 spot left · $90")
        let bare = try Self.decode(FindSessionCard.self, """
        {"kind":"camp","sessionId":null,"eventId":"evt_2","title":"Camp","providerName":"Alex","whenText":"Dec 14–16","levelText":null,"kidsOnly":true,
         "spotsText":null,"priceText":"from $225","needsOk":null,"link":"/e/evt_2"}
        """)
        #expect(FindCardText.whenLine(bare) == "Dec 14–16" && FindCardText.detailLine(bare) == "Alex · from $225")
        let person = try Self.decode(FindPersonCard.self, #"{"providerId":"prv_1","slug":"alex","name":"Alex","photoUrl":null,"roleLabel":"Coach","rating":null,"area":"Fremont","fromText":"from $60","nextOpenText":null}"#)
        #expect(FindCardText.personTypeLine(person) == "Coach · Fremont" && FindCardText.personDetailLine(person) == "from $60")
        let none = try Self.decode(FindPersonCard.self, #"{"providerId":"prv_2","slug":"sam","name":"Sam","photoUrl":null,"roleLabel":"Paid hitting","rating":null,"area":null,"fromText":null,"nextOpenText":null}"#)
        #expect(FindCardText.personTypeLine(none) == "Paid hitting" && FindCardText.personDetailLine(none) == nil)
    }

    @Test func routesComeFromTheServersTargetThenIdsAndNeverFromGuessedLinks() throws {
        #expect(FindRoute.session(Self.card(#","target":{"kind":"session","id":"ses_7"}"#)) == .sessionFromFind(id: "ses_7"))
        #expect(FindRoute.session(Self.card(#","target":{"kind":"event","id":"evt_7"}"#, kind: "camp")) == .event(id: "evt_7"))
        #expect(FindRoute.session(Self.card(#","target":{"kind":"web","id":"x"}"#)) == nil)
        #expect(FindRoute.session(Self.card()) == .sessionFromFind(id: "ses_1"))
        #expect(FindRoute.session(Self.parse(FindSessionCard.self, """
        {"kind":"tournament","sessionId":null,"eventId":"evt_3","title":"Open","providerName":"Alex","whenText":"Sat","levelText":null,"kidsOnly":true,
         "spotsText":null,"priceText":"$30","needsOk":null,"link":"/e/evt_3"}
        """)) == .event(id: "evt_3"))
        #expect(FindRoute.session(Self.parse(FindSessionCard.self, """
        {"kind":"session","sessionId":null,"eventId":null,"title":"x","providerName":"y","whenText":"z","levelText":null,"kidsOnly":false,
         "spotsText":null,"priceText":"$1","needsOk":null,"link":"/s/ses_1"}
        """)) == nil)
        let person = try Self.decode(FindPersonCard.self, #"{"providerId":"prv_1","slug":"alex-rivera","name":"Alex","photoUrl":null,"roleLabel":"Coach","rating":null,"area":null,"fromText":null,"nextOpenText":null}"#)
        #expect(FindRoute.person(person) == .provider(slug: "alex-rivera"))
    }

    @Test func theFindDayTravelsOnTheSessionAndEventLinks() {
        #expect(FindRoute.session(Self.card(), date: "2026-12-16") == .sessionFromFind(id: "ses_1"))
        #expect(FindRoute.session(Self.card(#","target":{"kind":"event","id":"evt_7"}"#, kind: "camp"), date: "2026-12-16") == .event(id: "evt_7", date: "2026-12-16"))
        #expect(AppLink.session(id: "ses_1", date: "2026-12-16").path == "/s/ses_1?date=2026-12-16")
        #expect(AppLink.session(id: "ses_1").path == "/s/ses_1")
        #expect(AppLink.parse("/s/ses_1?date=2026-12-16") == .session(id: "ses_1", date: "2026-12-16"))
    }

    @Test func aLateOrWrongViewerResultNeverReplacesTheCurrentSearch() {
        var load = FindLoad<Int>()
        let viewerA = ReadScope.confirmed(viewer: "usr_a:1", generation: 1)
        let viewerB = ReadScope.confirmed(viewer: "usr_b:2", generation: 2)
        let first = load.begin(scope: viewerA)
        let second = load.begin(scope: viewerA)
        #expect(load.accept(1, ticket: first, current: viewerA) == false && load.phase == .loading)
        #expect(load.accept(2, ticket: second, current: viewerB) == false && load.phase == .loading)
        #expect(load.accept(2, ticket: second, current: viewerA) && load.phase == .loaded(2))
        let third = load.begin(scope: viewerA)
        #expect(load.phase == .loading)
        #expect(load.fail("Offline", ticket: first, current: viewerA) == false)
        #expect(load.fail("Offline", ticket: third, current: viewerA) && load.phase == .failed("Offline"))
        let signedOut = load.begin(scope: .signedOut)
        #expect(load.accept(3, ticket: signedOut, current: viewerA) == false)
        #expect(load.accept(3, ticket: signedOut, current: .signedOut) && load.phase == .loaded(3))
    }

    @Test func playersSearchIsAlwaysAdultOnlyAndSendsEachFilterExactly() throws {
        let plain = try Self.object(PlayersFilters().input(query: "  sam  "))
        #expect(plain["query"] as? String == "sam" && plain["adultOnly"] as? Bool == true && Set(plain.keys) == ["query", "adultOnly"])
        let bareInput = try Self.object(PlayersFilters().input(query: "  "))
        #expect(bareInput["nearMiles"] as? Double == 20 && bareInput["query"] as? String == "" && Set(bareInput.keys) == ["query", "adultOnly", "nearMiles"])
        var onlyRole = PlayersFilters()
        onlyRole.role = .coach
        #expect(try Self.object(onlyRole.input(query: ""))["nearMiles"] == nil)
        #expect(PlayersFilters().isBareDefault(query: "") && PlayersFilters().isBareDefault(query: "x") == false && onlyRole.isBareDefault(query: "") == false)
        var filters = PlayersFilters()
        filters.role = .hitter
        filters.level = .mine
        filters.area = .sanJose
        let exact = try Self.object(filters.input(query: "@dave"))
        #expect(exact["role"] as? String == "hitter" && exact["level"] as? String == "mine" && exact["area"] as? String == "San Jose" && exact["query"] as? String == "@dave")
        #expect(PlayersRole.allCases.map(\.label) == ["All", "Coach", "Paid hitting", "Player"])
        #expect(PlayersRole.allCases.map(\.apiValue) == [nil, "coach", "hitter", "player"])
        #expect(PlayersLevel.allCases.map(\.label) == ["All levels", "My level"] && PlayersLevel.allCases.map(\.apiValue) == [nil, "mine"])
        #expect(PlayersArea.allCases.map(\.label) == ["Any", "Fremont", "San Jose", "Oakland"] && PlayersArea.allCases.map(\.apiValue) == [nil, "Fremont", "San Jose", "Oakland"])
        #expect(PlayersFilters().hasFilters == false && filters.hasFilters)
    }

    @Test func playersResultsDecodeWithoutAnyChildFieldAndOpenOnlyTheirExplicitTargets() throws {
        let result = try Self.decode(PlayersSearchResult.self, """
        {"phone":null,"nearApplied":true,"nearCity":"Fremont","results":[
          {"userId":"usr_1","playerId":"pl_1","providerId":"prv_1","slug":"alex-rivera","name":"Alex Rivera","username":"alex","photoUrl":null,"role":"both",
           "roleLabel":"Coach · Paid hitting","city":"Fremont","ratingText":"NTRP 4.5","connection":null,"kids":[{"playerId":"pl_k","name":"Kid Name","age":9}],
           "target":{"kind":"provider","slug":"alex-rivera","userId":"usr_1","href":"/p/alex-rivera"}},
          {"userId":"usr_2","playerId":"pl_2","providerId":null,"slug":null,"name":"Maya Chen","username":"maya","photoUrl":null,"role":"player",
           "roleLabel":"Player","city":null,"ratingText":"NTRP 3.5","connection":"connected","kids":[],
           "target":{"kind":"adult","slug":null,"userId":"usr_2","href":"/players/usr_2"}}]}
        """)
        #expect(result.results.map(\.name) == ["Alex Rivera", "Maya Chen"] && result.nearApplied == true)
        #expect(PlayersText.subtitle(result.results[0]) == "Coach · Paid hitting · NTRP 4.5 · Fremont · @alex")
        #expect(PlayersText.subtitle(result.results[1]) == "Player · NTRP 3.5 · @maya")
        #expect(PlayersText.route(result.results[0]) == .provider(slug: "alex-rivera") && PlayersText.route(result.results[1]) == .player(userId: "usr_2"))
        let bare = PlayersFilters()
        var filtered = PlayersFilters()
        filtered.area = .fremont
        #expect(PlayersText.nearHeader(result, query: "", filters: bare) == "Near Fremont" && PlayersText.nearHeader(result, query: "  ", filters: bare) == "Near Fremont")
        #expect(PlayersText.nearHeader(result, query: "al", filters: bare) == nil && PlayersText.nearHeader(result, query: "", filters: filtered) == nil)
        let flat = try Self.decode(PlayersSearchResult.self, #"{"phone":null,"results":[]}"#)
        #expect(flat.nearApplied == nil && flat.nearCity == nil && PlayersText.nearHeader(flat, query: "", filters: PlayersFilters()) == nil)
        let noCity = try Self.decode(PlayersSearchResult.self, """
        {"nearApplied":true,"nearCity":"  ","results":[{"userId":"usr_5","playerId":null,"providerId":"prv_5","slug":"sam","name":"Sam","username":"sam","photoUrl":null,"role":"hitter","roleLabel":"Paid hitting","city":null,"ratingText":null}]}
        """)
        #expect(PlayersText.nearHeader(noCity, query: "", filters: PlayersFilters()) == nil)
        let nullCity = try Self.decode(PlayersSearchResult.self, """
        {"nearApplied":true,"nearCity":null,"results":[{"userId":"usr_5","playerId":null,"providerId":"prv_5","slug":"sam","name":"Sam","username":"sam","photoUrl":null,"role":"hitter","roleLabel":"Paid hitting","city":null,"ratingText":null}]}
        """)
        #expect(PlayersText.nearHeader(nullCity, query: "", filters: PlayersFilters()) == nil)
        let empty = try Self.decode(PlayersSearchResult.self, #"{"nearApplied":true,"nearCity":"Fremont","results":[]}"#)
        #expect(PlayersText.nearHeader(empty, query: "", filters: PlayersFilters()) == nil)
        let stale = try Self.decode(PlayersSearchResult.self, """
        {"results":[{"userId":"usr_3","playerId":"pl_3","providerId":"prv_3","slug":"retired-coach","name":"Pat Lee","username":"pat","photoUrl":null,"role":"player",
                     "roleLabel":"Player","city":"Oakland","ratingText":null}],"nearApplied":false,"nearCity":"Oakland"}
        """)
        #expect(PlayersText.route(stale.results[0]) == nil)
        #expect(PlayersText.nearHeader(stale, query: "", filters: PlayersFilters()) == nil)
        let unmarked = try Self.decode(PlayersSearchResult.self, #"{"results":[{"userId":"usr_4","playerId":null,"providerId":"prv_4","slug":"sam","name":"Sam","username":"sam","photoUrl":null,"role":"hitter","roleLabel":"Paid hitting","city":null,"ratingText":null,"target":{"kind":"provider","slug":"sam","userId":"usr_4","href":"/p/sam"}}]}"#)
        #expect(PlayersText.nearHeader(unmarked, query: "", filters: PlayersFilters()) == nil && PlayersText.route(unmarked.results[0]) == .provider(slug: "sam"))
    }

    @Test func theTimeColumnShowsStartAndEndInTheCardsZoneAndCollapsesWhenTheyMatch() {
        let timed = Self.card(#","startsAt":"2026-12-09T00:30:00.000Z","endsAt":"2026-12-09T01:30:00.000Z","timezone":"America/Los_Angeles""#)
        #expect(FindCardText.timeLines(timed) == ["4:30 PM", "5:30 PM"])
        let whole = Self.card(#","startsAt":"2026-12-02T23:00:00.000Z","endsAt":"2026-12-03T00:00:00.000Z","timezone":"America/Los_Angeles""#)
        #expect(FindCardText.timeLines(whole) == ["3 PM", "4 PM"])
        let single = Self.card(#","startsAt":"2026-12-12T16:30:00.000Z","endsAt":null,"timezone":"America/Los_Angeles""#)
        #expect(FindCardText.timeLines(single) == ["8:30 AM"])
        #expect(FindCardText.timeLines(Self.card()) == [])
        #expect(FindCardTime.lines(startsAt: "not-a-date", endsAt: nil, timeZone: nil) == [])
    }

    @Test func theRightStatusIsAvailableForOpenSlotsAndSpotsOtherwise() {
        func status(_ json: String) -> String? {
            FindCardText.status(Self.parse(FindSessionCard.self, json))
        }
        #expect(status(#"{"kind":"session","sessionId":"s1","eventId":null,"title":"t","providerName":"p","whenText":"w","levelText":null,"kidsOnly":false,"spotsText":"1 spot left","priceText":"$1","needsOk":null,"link":"/s/s1","lessonKind":"private"}"#) == "Available")
        #expect(status(#"{"kind":"session","sessionId":"s1","eventId":null,"title":"t","providerName":"p","whenText":"w","levelText":null,"kidsOnly":false,"spotsText":"1 spot left","priceText":"$1","needsOk":null,"link":"/s/s1","lessonKind":"hitting"}"#) == "Available")
        #expect(status(#"{"kind":"session","sessionId":"s1","eventId":null,"title":"t","providerName":"p","whenText":"w","levelText":null,"kidsOnly":false,"spotsText":"1 spot left","priceText":"$1","needsOk":null,"link":"/s/s1","lessonKind":"private","availability":"waitlist"}"#) == "1 spot left")
        #expect(status(#"{"kind":"session","sessionId":"s1","eventId":null,"title":"t","providerName":"p","whenText":"w","levelText":null,"kidsOnly":false,"spotsText":"2 spots left","priceText":"$1","needsOk":null,"link":"/s/s1","lessonKind":"group","availability":"open"}"#) == "2 spots left")
        #expect(status(#"{"kind":"tournament","sessionId":null,"eventId":"e1","title":"t","providerName":"p","whenText":"w","levelText":null,"kidsOnly":false,"spotsText":null,"priceText":"$1","needsOk":null,"link":"/e/e1"}"#) == nil)
        #expect(status(#"{"kind":"camp","sessionId":null,"eventId":"e2","title":"t","providerName":"p","whenText":"w","levelText":null,"kidsOnly":false,"spotsText":"9 spots left","priceText":"$1","needsOk":null,"link":"/e/e2"}"#) == "9 spots left")
    }

    @Test func aBookedCardNamesTheEnrolledChildrenOrYou() {
        let juniors = [FindChild(id: "pl_noah", firstName: "Noah"), FindChild(id: "pl_leo", firstName: "Leo")]
        let noah = Self.card(#","booked":true,"enrolled":[{"playerId":"pl_noah","name":"Noah Kim"}]"#)
        #expect(FindCardText.status(noah, juniors: juniors) == "Noah is in")
        let both = Self.card(#","booked":true,"enrolled":[{"playerId":"pl_noah","name":"Noah Kim"},{"playerId":"pl_leo","name":"Leo Kim"}]"#)
        #expect(FindCardText.status(both, juniors: juniors) == "Noah and Leo are in")
        let selfOnly = Self.card(#","booked":true,"enrolled":[{"playerId":"pl_dave","name":"Dave Kim"}]"#)
        #expect(FindCardText.status(selfOnly, juniors: juniors) == "You’re booked")
        #expect(FindCardText.status(selfOnly, juniors: juniors, forSelf: true) == "You’re booked")
        let silent = Self.card(#","booked":true"#)
        #expect(FindCardText.status(silent, juniors: juniors, forChild: "Noah") == "1 spot left")
        #expect(FindCardText.status(silent) == "1 spot left")
        #expect(FindCardText.status(silent, juniors: juniors) == "1 spot left")
        #expect(FindCardText.status(silent, juniors: juniors, forSelf: true) == "1 spot left")
        #expect(FindCardText.status(both, juniors: juniors, forSelf: true) == "Noah and Leo are in")
        #expect(FindCardText.status(selfOnly, juniors: juniors, forChild: "Noah") == "You’re booked")
        #expect(FindCardText.andList(["Noah", "Leo", "Max"]) == "Noah, Leo and Max")
    }

    @Test func theLevelChipCarriesTheActivePlayersRating() {
        let noah = FindLevelNote(forName: "Noah Kim", text: "UTR 4.5")
        #expect(FindLevelChip.title(base: "Noah’s level", anyLevel: false, activeFirstName: "Noah", level: noah) == "Noah’s level · UTR 4.5")
        #expect(FindLevelChip.title(base: "Noah’s level", anyLevel: true, activeFirstName: "Noah", level: noah) == "Noah’s level")
        #expect(FindLevelChip.title(base: "Leo’s level", anyLevel: false, activeFirstName: "Leo", level: noah) == "Leo’s level")
        #expect(FindLevelChip.title(base: "My level", anyLevel: false, activeFirstName: nil, level: noah) == "My level")
        #expect(FindLevelChip.title(base: "My level", anyLevel: false, activeFirstName: "Dave", level: nil) == "My level")
    }

    @Test func classesCampsAndTournamentsTakeTheirKindPicture() {
        #expect(FindKindPicture.key(Self.card(#","lessonKind":"group""#)) == "group")
        #expect(FindKindPicture.key(Self.card(#","lessonKind":"semi_private""#)) == "group")
        #expect(FindKindPicture.key(Self.card("", kind: "camp")) == "camp")
        #expect(FindKindPicture.key(Self.card("", kind: "tournament")) == "tournament")
        #expect(FindKindPicture.key(Self.card(#","lessonKind":"private""#)) == nil)
        #expect(FindKindPicture.key(Self.card(#","lessonKind":"hitting""#)) == nil)
    }

    @Test func thePersonAnswerCarriesTheInviteChildrenOldestFirstAndToleratesItsAbsence() throws {
        let with = #"{"userId":"u_dave","name":"Dave Kim","username":"dave","photoUrl":null,"roleLabel":"Parent","city":null,"ratingText":null,"target":null,"invite":{"players":[{"playerId":"pl_noah","name":"Noah"},{"playerId":"pl_leo","name":"Leo"}]}}"#
        let decoded = try VamoJSON.decoder().decode(PlayerProfile.self, from: Data(with.utf8))
        #expect(decoded.invite?.players.map(\.playerId) == ["pl_noah", "pl_leo"])
        #expect(decoded.invite?.players.map(\.name) == ["Noah", "Leo"])
        let without = #"{"userId":"u_ann","name":"Ann","username":"ann","photoUrl":null,"roleLabel":"Player","city":null,"ratingText":null,"target":null}"#
        #expect(try VamoJSON.decoder().decode(PlayerProfile.self, from: Data(without.utf8)).invite == nil)
    }

    @Test func anInvitedCardNamesWhoIsInvitedAndOpensTheClass() throws {
        let card = Self.parse(FindSessionCard.self, #"{"kind":"session","sessionId":"s1","eventId":null,"title":"Kim Group","providerName":"Alex Rivera","whenText":"Sat","levelText":null,"kidsOnly":false,"booked":false,"invited":true,"invitedPlayers":[{"playerId":"pl_noah","name":"Noah Kim","bookingId":"bkg_1","inviteLink":"/b/bkg_1","holdUntil":null,"holdText":"Confirm by Fri, Dec 4."},{"playerId":"pl_leo","name":"Leo Kim","bookingId":"bkg_2","inviteLink":"/b/bkg_2","holdUntil":null,"holdText":"Confirm by Fri, Dec 4."}],"spotsText":"6 spots left","priceText":"$55","needsOk":null,"link":"/s/s1","lessonKind":"group"}"#)
        #expect(FindCardText.invitedStatus(card, selfPlayerId: "pl_me") == "Noah and Leo are invited")
        #expect(FindCardText.invitedStatus(card, selfPlayerId: "pl_noah") == "Leo is invited")
        #expect(FindCardText.invitedLine(card, selfPlayerId: "pl_me") == "Noah and Leo · Confirm by Fri, Dec 4.")
        #expect(FindRoute.session(card) == .sessionFromFind(id: "s1"))
    }

    @Test func anInvitedSelfShowsOnlyTheHoldAndABookedCardKeepsBooked() throws {
        let me = Self.parse(FindSessionCard.self, #"{"kind":"session","sessionId":"s1","eventId":null,"title":"t","providerName":"p","whenText":"w","levelText":null,"kidsOnly":false,"booked":false,"invited":true,"invitedPlayers":[{"playerId":"pl_me","name":"Maya Chen","bookingId":"bkg_9","inviteLink":"/b/bkg_9","holdUntil":null,"holdText":"Confirm by Thu."}],"spotsText":null,"priceText":"$1","needsOk":null,"link":"/s/s1"}"#)
        #expect(FindCardText.invitedStatus(me, selfPlayerId: "pl_me") == "Invited")
        #expect(FindCardText.invitedLine(me, selfPlayerId: "pl_me") == "Confirm by Thu.")
        let booked = Self.parse(FindSessionCard.self, #"{"kind":"session","sessionId":"s1","eventId":null,"title":"t","providerName":"p","whenText":"w","levelText":null,"kidsOnly":false,"booked":true,"invited":true,"invitedPlayers":[],"spotsText":null,"priceText":"$1","needsOk":null,"link":"/s/s1","target":{"kind":"session","id":"s1"}}"#)
        #expect(FindCardText.status(booked) == nil)
        #expect(FindCardText.invitedStatus(booked, selfPlayerId: "pl_me") == nil)
        #expect(FindRoute.session(booked) == .sessionFromFind(id: "s1"))
    }

    @Test func aFullCampSaysInvitedToTheChildAndTheAdultWithAnInvite() {
        func camp(_ playerId: String, _ name: String) -> FindSessionCard {
            Self.parse(FindSessionCard.self, #"{"kind":"camp","sessionId":null,"eventId":"evt_1","title":"Serve Camp","providerName":"p","whenText":"w","levelText":null,"kidsOnly":false,"booked":false,"offeredPlayers":[],"invited":true,"invitedPlayers":[{"playerId":"\#(playerId)","name":"\#(name)","bookingId":null,"registrationId":"reg_1","inviteLink":"/r/reg_1","holdUntil":"2027-01-17T17:00:00.000Z","holdText":"Confirm by Sun, Jan 17 at 9 AM."}],"spotsText":"Full · waitlist","priceText":"Free","needsOk":null,"link":"/e/evt_1"}"#)
        }
        let maya = camp("pl_me", "Maya Chen")
        #expect(maya.invitedPlayers.first?.registrationId == "reg_1")
        #expect(FindCardText.invitedStatus(maya, selfPlayerId: "pl_me") == "Invited")
        #expect(FindCardText.invitedLine(maya, selfPlayerId: "pl_me") == "Confirm by Sun, Jan 17 at 9 AM.")
        let leo = camp("pl_leo", "Leo Kim")
        #expect(FindCardText.invitedStatus(leo, selfPlayerId: "pl_me") == "Leo is invited")
        #expect(FindCardText.invitedLine(leo, selfPlayerId: "pl_me") == "Leo · Confirm by Sun, Jan 17 at 9 AM.")
    }

    @Test func aRealOpenTimeRowOpensTheBookScreenWithDayAndTime() throws {
        let card = try Self.decode(FindSessionCard.self, #"""
        {"kind": "openTime", "sessionId": null, "eventId": null, "slotToken": "eyJwIjoicHJvX2Q5MGFjMWMwMDIyMzQyZjY4Y2UyNmE4ZDhkMzM2ZmU5IiwiciI6InByaXZhdGUiLCJzIjoiMjAyNi0xMi0wOVQyMzowMDowMC4wMDBaIiwiZSI6IjIwMjYtMTItMTBUMDA6MDA6MDAuMDAwWiIsImMiOiJ4ZGR1cDFBNlNlMWNyaDlRbXh5SG9pIiwiJCI6ODAwMCwibSI6NjAsIngiOjE3OTgxNDA3NTA5Nzh9.6NsocHCchIrUbXUFQz0WdYbohwOLFwXF6lyqnWa6e08", "title": "Alex Rivera", "providerName": "Alex Rivera", "placeText": "Find Court", "whenText": "Wed, Dec 9, 3:00 PM", "booked": false, "enrolled": [], "invited": false, "invitedPlayers": [], "levelText": null, "kidsOnly": false, "spotsText": "Available", "priceText": "$80", "needsOk": null, "link": "/p/alex-rivera/book?date=2026-12-09&startsAt=2026-12-09T23:00:00.000Z", "lessonKind": "private", "typeText": "Private lesson \u00b7 1 player", "providerSlug": "alex-rivera", "providerPhotoUrl": null, "startsAt": "2026-12-09T23:00:00.000Z", "endsAt": "2026-12-10T00:00:00.000Z", "timezone": "America/Los_Angeles", "rangeText": "Wed, Dec 9 \u00b7 3:00 PM \u2013 4:00 PM", "occurrenceText": "Wed, Dec 9 \u00b7 3\u20134 PM", "scheduleText": null, "waitlistPosition": null, "capacity": 1, "spotsLeft": 1, "availability": "open", "weekly": false, "recurrence": null, "dayCount": null, "amountCents": 8000, "amountIsFrom": false, "target": {"kind": "openTime", "id": "eyJwIjoicHJvX2Q5MGFjMWMwMDIyMzQyZjY4Y2UyNmE4ZDhkMzM2ZmU5IiwiciI6InByaXZhdGUiLCJzIjoiMjAyNi0xMi0wOVQyMzowMDowMC4wMDBaIiwiZSI6IjIwMjYtMTItMTBUMDA6MDA6MDAuMDAwWiIsImMiOiJ4ZGR1cDFBNlNlMWNyaDlRbXh5SG9pIiwiJCI6ODAwMCwibSI6NjAsIngiOjE3OTgxNDA3NTA5Nzh9.6NsocHCchIrUbXUFQz0WdYbohwOLFwXF6lyqnWa6e08"}}
        """#)
        #expect(card.kind == "openTime" && card.target?.kind == "openTime")
        #expect(FindRoute.session(card) == .openTimes(slug: "alex-rivera", date: "2026-12-09", startsAt: "2026-12-09T23:00:00.000Z", playerId: nil, role: "private"))
        #expect(FindRoute.session(card, forPlayer: "pl_noah") == .openTimes(slug: "alex-rivera", date: "2026-12-09", startsAt: "2026-12-09T23:00:00.000Z", playerId: "pl_noah", role: "private"))
    }

    @Test func anOpenTimeRowCarriesItsKindIntoTheBookScreen() throws {
        let hitting = Self.parse(FindSessionCard.self, #"{"kind":"openTime","sessionId":null,"eventId":null,"title":"Sam Okafor","providerName":"Sam Okafor","providerSlug":"sam-okafor","whenText":"Thu, Dec 10, 5:00 PM","kidsOnly":false,"spotsText":"Available","priceText":"$50","needsOk":null,"link":"/p/sam-okafor","lessonKind":"hitting","startsAt":"2026-12-11T01:00:00.000Z","timezone":"America/Los_Angeles","target":{"kind":"openTime","id":"tok.h1"}}"#)
        #expect(FindRoute.session(hitting) == .openTimes(slug: "sam-okafor", date: "2026-12-10", startsAt: "2026-12-11T01:00:00.000Z", playerId: nil, role: "hitting"))
        #expect(FindCardText.typeLine(hitting) == "Paid hitting · 1 player")
        let kindless = Self.card(#","target":{"kind":"openTime","id":"tok.1"},"providerSlug":"alex-rivera","startsAt":"2026-12-09T23:00:00.000Z","timezone":"America/Los_Angeles""#, kind: "openTime")
        #expect(FindRoute.session(kindless) == .openTimes(slug: "alex-rivera", date: "2026-12-09", startsAt: "2026-12-09T23:00:00.000Z", playerId: nil, role: nil))
    }

    @Test func everyServerTargetKindRoutesAndUnknownKindsFallBackToTheCoach() throws {
        let session = Self.card(#","target":{"kind":"session","id":"ses_1"}"#)
        #expect(FindRoute.session(session) == .sessionFromFind(id: "ses_1"))
        let event = Self.card(#","target":{"kind":"event","id":"evt_1"}"#, kind: "camp")
        #expect(FindRoute.session(event) == .event(id: "evt_1", date: nil))
        let slot = Self.card(#","target":{"kind":"openTime","id":"tok.1"},"providerSlug":"alex-rivera","startsAt":"2026-12-09T23:00:00.000Z","timezone":"America/Los_Angeles""#, kind: "openTime")
        #expect(FindRoute.session(slot) == .openTimes(slug: "alex-rivera", date: "2026-12-09", startsAt: "2026-12-09T23:00:00.000Z", playerId: nil))
        let future = Self.card(#","target":{"kind":"dayPass","id":"dp_1"},"providerSlug":"alex-rivera""#)
        #expect(FindRoute.session(future) == .provider(slug: "alex-rivera"))
    }
}
