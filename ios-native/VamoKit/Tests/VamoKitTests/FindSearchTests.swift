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

    @Test func anAdultWithNoChildrenSearchesTheirOwnFitWithLevelOnByDefault() {
        let filters = FindFilters()
        let input = filters.input(query: "", viewer: Self.adult)
        #expect(input == FindSearchInput(what: nil, forPlayer: .selfFit, matchLevel: true))
        #expect(filters.levelLabel(Self.adult) == "Your level")
        var any = FindFilters()
        any.anyLevel = true
        #expect(any.input(query: "", viewer: Self.adult).matchLevel == false)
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
        #expect(input.q == "Fremont" && input.audience == "kids" && input.matchLevel)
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
        #expect(filters.input(query: "", viewer: Self.parent).forPlayer == .browse)
    }

    @Test func aChildThatIsNoLongerAuthorizedIsNeverSent() {
        var filters = FindFilters()
        filters.toggleChild("pl_removed")
        let input = filters.input(query: "", viewer: Self.parent)
        #expect(input.forPlayer == .browse && input.matchLevel == false)
        #expect(filters.levelLabel(Self.parent) == nil)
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
        #expect(FindRoute.session(Self.card(#","target":{"kind":"session","id":"ses_7"}"#)) == .session(id: "ses_7"))
        #expect(FindRoute.session(Self.card(#","target":{"kind":"event","id":"evt_7"}"#, kind: "camp")) == .event(id: "evt_7"))
        #expect(FindRoute.session(Self.card(#","target":{"kind":"web","id":"x"}"#)) == nil)
        #expect(FindRoute.session(Self.card()) == .session(id: "ses_1"))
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
        filters.level = .high
        filters.area = .sanJose
        let exact = try Self.object(filters.input(query: "@dave"))
        #expect(exact["role"] as? String == "hitter" && exact["level"] as? String == "high" && exact["area"] as? String == "San Jose" && exact["query"] as? String == "@dave")
        #expect(PlayersRole.allCases.map(\.label) == ["All", "Coach", "Paid hitting", "Player"])
        #expect(PlayersRole.allCases.map(\.apiValue) == [nil, "coach", "hitter", "player"])
        #expect(PlayersLevel.allCases.map(\.label) == ["Any", "Up to 3.5", "4.0+"] && PlayersLevel.allCases.map(\.apiValue) == [nil, "low", "high"])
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
}
