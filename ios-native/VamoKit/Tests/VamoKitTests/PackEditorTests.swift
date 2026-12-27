import Foundation
import Testing
@testable import VamoKit

struct PackEditorTests {
    private static func pack(_ json: String) throws -> OwnPackage {
        try JSONDecoder().decode(OwnPackage.self, from: Data(json.utf8))
    }

    private static let privatePack = #"{"id":"pkg_a","name":"10 private lessons","credits":10,"priceCents":80000,"validDays":180,"durationMinutes":60,"kinds":["private"],"active":true}"#
    private static let groupPack = #"{"id":"pkg_b","name":"6 group lessons","credits":6,"priceCents":24000,"validDays":90,"durationMinutes":null,"kinds":["semi_private","group"],"active":false}"#
    private static let hittingPack = #"{"id":"pkg_c","name":"5 hitting sessions","credits":5,"priceCents":27500,"validDays":null,"durationMinutes":90,"kinds":["hitting"],"active":true}"#

    private static func object<T: Encodable>(_ value: T) throws -> [String: Any] {
        try #require(try JSONSerialization.jsonObject(with: JSONEncoder().encode(value)) as? [String: Any])
    }

    @Test func chipsMapToTheServerKindsInCanonicalOrderWithGroupMeaningBothGroupKinds() {
        #expect(PackKind.allCases.map(\.label) == ["Private", "Group", "Paid hitting"])
        #expect(PackKinds.canonical == ["private", "semi_private", "group", "hitting"])
        #expect(PackKinds.api([.hitting, .group, .privateLesson]) == ["private", "semi_private", "group", "hitting"])
        #expect(PackKinds.api([.group]) == ["semi_private", "group"] && PackKinds.api([.hitting]) == ["hitting"] && PackKinds.api([]) == [])
    }

    @Test func serverKindsBecomeChipsAndALegacySemiPrivateReadsAsGroup() {
        #expect(PackKinds.chips(["private"]) == [.privateLesson])
        #expect(PackKinds.chips(["semi_private"]) == [.group])
        #expect(PackKinds.chips(["group", "semi_private", "hitting"]) == [.group, .hitting])
        #expect(PackKinds.chips(["private", "group"]) == [.privateLesson, .group] && PackKinds.chips(["mystery"]).isEmpty)
    }

    @Test func onlyPrivateAndHittingNeedASoldLength() {
        #expect(PackKinds.needsDuration([.privateLesson]) && PackKinds.needsDuration([.hitting]) && PackKinds.needsDuration([.group, .hitting]))
        #expect(!PackKinds.needsDuration([.group]) && !PackKinds.needsDuration([]))
    }

    @Test func aNewPackStartsWithTheApprovedDefaultsAndAClientId() {
        let draft = PackDraft.fresh(id: PackIdentity.newId(bytes: { Array(repeating: 171, count: 16) }))
        #expect(draft.id == "pkg_" + String(repeating: "ab", count: 16) && draft.isNew && draft.name == "10 private lessons" && draft.kinds == [.privateLesson])
        #expect(draft.lengthMinutes == 60 && draft.lessons == 10 && draft.priceText.isEmpty && draft.validDays == 180 && draft.active)
        #expect(PackDraft.fresh(hittingOnly: true).kinds == [.hitting])
    }

    @Test func clientIdsAreThirtyTwoLowercaseHexAfterPkgAndNothingElse() {
        #expect(PackIdentity.isClientId(PackIdentity.newId()))
        #expect(PackIdentity.newId().count == 36 && PackIdentity.newId() != PackIdentity.newId())
        #expect(!PackIdentity.isClientId("pkg_" + String(repeating: "A", count: 32)) && !PackIdentity.isClientId("pkg_abc") && !PackIdentity.isClientId("pk_" + String(repeating: "a", count: 32)))
        #expect(!PackIdentity.isClientId("pkg_" + String(repeating: "g", count: 32)) && !PackIdentity.isClientId("pkg_" + String(repeating: "a", count: 33)))
    }

    @Test func aSavedPackReopensExactlyAndKeepsAnOddLengthAndValidity() throws {
        let draft = PackDraft(try Self.pack(Self.privatePack))
        #expect(draft.id == "pkg_a" && !draft.isNew && draft.kinds == [.privateLesson] && draft.lengthMinutes == 60 && draft.lessons == 10)
        #expect(draft.priceText == "800" && draft.validDays == 180 && draft.active)
        var odd = draft
        odd.lengthMinutes = 45
        odd.validDays = 45
        #expect(odd.lengthOptions == [45, 60, 90, 120] && odd.validityOptions.map(\.label) == ["3 months", "6 months", "12 months", "No expiry", "45 days"])
        #expect(draft.lengthOptions == [60, 90, 120] && draft.validityOptions.count == 4)
    }

    @Test func problemsUseTheApprovedWordsInTheApprovedOrder() {
        var draft = PackDraft.fresh()
        #expect(draft.problem == .price && PackProblem.price.message == "Enter a price greater than $0.")
        draft.priceText = "800"
        #expect(draft.problem == nil)
        draft.kinds = []
        #expect(draft.problem == .kinds && PackProblem.kinds.message == "Select at least one lesson type.")
        draft.name = "   "
        #expect(draft.problem == .name && PackProblem.name.message == "Enter a pack name.")
    }

    @Test func pricesParseToCentsAndRejectAnythingThatIsNotAPositiveAmount() {
        #expect(PackPrice.cents("800") == 80_000 && PackPrice.cents("$800.50") == 80_050 && PackPrice.cents("1,200") == 120_000 && PackPrice.cents(" 12.5 ") == 1_250)
        #expect(PackPrice.cents("") == nil && PackPrice.cents("abc") == nil && PackPrice.cents("1.2.3") == nil && PackPrice.cents("-5") == nil && PackPrice.cents("1e3") == nil)
        #expect(PackPrice.text(cents: 80_000) == "800" && PackPrice.text(cents: 80_050) == "800.50" && PackPrice.text(cents: 1_205) == "12.05")
        var zero = PackDraft.fresh()
        zero.priceText = "0"
        #expect(zero.problem == .price && zero.input() == nil)
    }

    @Test func theSaveInputCarriesTheClientIdKindsAndTheLengthOnlyWhenItMatters() throws {
        var draft = PackDraft.fresh(id: "pkg_" + String(repeating: "a", count: 32))
        draft.priceText = "800"
        draft.name = "  10 private lessons  "
        let sent = try #require(draft.input())
        #expect(sent.id == draft.id && sent.name == "10 private lessons" && sent.credits == 10 && sent.priceCents == 80_000 && sent.validDays == 180)
        #expect(sent.durationMinutes == 60 && sent.kinds == ["private"] && sent.active)
        var groupOnly = draft
        groupOnly.kinds = [.group]
        let group = try Self.object(try #require(groupOnly.input()))
        #expect(group["durationMinutes"] == nil && group["kinds"] as? [String] == ["semi_private", "group"])
        var mixed = draft
        mixed.kinds = [.privateLesson, .group]
        #expect(try Self.object(try #require(mixed.input()))["durationMinutes"] as? Int == 60)
    }

    @Test func noExpiryIsSentAsAnExplicitNullSoAnEditCanClearIt() throws {
        var draft = PackDraft.fresh(id: "pkg_" + String(repeating: "b", count: 32))
        draft.priceText = "275"
        draft.validDays = nil
        let body = try Self.object(try #require(draft.input()))
        #expect(body["validDays"] is NSNull && Set(body.keys) == ["id", "name", "credits", "priceCents", "validDays", "durationMinutes", "kinds", "active"])
    }

    @Test func hidingKeepsEverythingAndOnlySwitchesActiveOff() throws {
        let draft = PackDraft(try Self.pack(Self.privatePack))
        let hidden = draft.hidden()
        #expect(!hidden.active && hidden.id == draft.id && hidden.name == draft.name && hidden.kinds == draft.kinds && hidden.priceText == draft.priceText)
        #expect(try #require(hidden.input()).active == false && hidden.input()?.priceCents == 80_000)
    }

    @Test func lessonCountsStayBetweenOneAndNinetyNine() {
        var draft = PackDraft.fresh()
        draft.setLessons(0)
        #expect(draft.lessons == 1)
        draft.setLessons(250)
        #expect(draft.lessons == 99)
        draft.setLessons(12)
        #expect(draft.lessons == 12)
    }

    @Test func thePerLessonHintFollowsThePriceAndSaysSessionsForHitting() {
        var draft = PackDraft.fresh()
        #expect(draft.perLessonHint == "Price per lesson appears here.")
        draft.priceText = "800"
        #expect(draft.perLessonHint == "$80 per lesson")
        draft.priceText = "575"
        draft.setLessons(5)
        #expect(draft.perLessonHint == "$115 per lesson")
        draft.kinds = [.hitting]
        draft.priceText = "275"
        #expect(draft.perLessonHint == "$55 per session")
        draft.priceText = "100"
        draft.setLessons(3)
        #expect(draft.perLessonHint == "$33.33 per session")
        draft.priceText = ""
        #expect(draft.perLessonHint == "Price per session appears here.")
    }

    @Test func listLinesMatchTheApprovedRows() throws {
        let privatePack = try Self.pack(Self.privatePack), group = try Self.pack(Self.groupPack), hitting = try Self.pack(Self.hittingPack)
        #expect(PackText.terms(privatePack) == "60 min · $800 · Valid 6 months" && PackText.summary(privatePack) == "10 lessons · Private")
        #expect(PackText.terms(group) == "$240 · Valid 3 months" && PackText.summary(group) == "6 lessons · Group")
        #expect(PackText.terms(hitting) == "90 min · $275 · No expiry" && PackText.summary(hitting) == "5 sessions · Paid hitting")
        let mixed = try Self.pack(#"{"id":"pkg_d","name":"5 flexible lessons","credits":5,"priceCents":57500,"validDays":365,"durationMinutes":120,"kinds":["private","group"],"active":true}"#)
        #expect(PackText.terms(mixed) == "120 min · $575 · Valid 12 months" && PackText.summary(mixed) == "5 lessons · Private · Group")
        #expect(PackText.state(active: true) == "Active" && PackText.state(active: false) == "Hidden" && PackText.validity(days: 45) == "Valid 45 days")
    }

    @Test func theCopyIsTheApprovedCopy() {
        #expect(PackText.heading == "Packs" && PackText.newPack == "New pack" && PackText.showOnProfile == "Show on your profile")
        #expect(PackText.hideAction == "Hide pack" && PackText.hideTitle == "Hide pack?" && PackText.hideConfirm == "Hide pack" && PackText.cancel == "Cancel" && PackText.hiddenToast == "Pack hidden")
        #expect(PackText.hideBody == "Existing buyers keep their credits. This pack will be removed from your profile and will no longer be available to buy.")
        #expect(!PackText.hideBody.contains("delete") && !PackText.hiddenToast.contains("deleted"))
    }

    @Test func theStatusLineAsksForAPriceUntilTheFirstSaveThenSaysChangesSave() {
        #expect(PackText.status(isNew: true, savedOnce: false, notice: nil) == "Add a price to save this pack.")
        #expect(PackText.status(isNew: true, savedOnce: true, notice: nil) == "Changes save automatically.")
        #expect(PackText.status(isNew: false, savedOnce: false, notice: nil) == "Changes save automatically.")
        #expect(PackText.status(isNew: false, savedOnce: false, notice: "Saved") == "Saved")
        #expect(PackText.status(isNew: true, savedOnce: false, notice: "Enter a price greater than $0.") == "Enter a price greater than $0.")
    }

    @Test func autosaveIsSingleFlightAndRunsOnceMoreWhenEditedDuringASave() {
        var queue = PackSaveQueue()
        let first = queue.requested()
        let second = queue.requested()
        let third = queue.requested()
        #expect(first && !second && !third && queue.inFlight && queue.dirty)
        let again = queue.finished()
        #expect(again && queue.inFlight && !queue.dirty)
        let done = queue.finished()
        #expect(!done && !queue.inFlight)
        let next = queue.requested()
        let idle = queue.finished()
        #expect(next && !idle && !queue.inFlight)
    }

    @Test func clearingValidDaysAndMinutesSendsExplicitNullsAndAlwaysSendsActive() throws {
        let cleared = PackChangeInput(PackSaveInput(id: "pkg_1", name: "Ten", credits: 10, priceCents: 5000, validDays: nil, durationMinutes: nil, kinds: ["private"], active: false))
        let body = try JSONSerialization.jsonObject(with: VamoJSON.encoder().encode(cleared)) as? [String: Any]
        #expect(body?["validDays"] is NSNull && body?["durationMinutes"] is NSNull)
        #expect(body?["active"] as? Bool == false && body?["packageId"] as? String == "pkg_1")
        let created = PackCreateInput(PackSaveInput(id: "pkg_1", name: "Ten", credits: 10, priceCents: 5000, validDays: nil, durationMinutes: nil, kinds: ["private"], active: true))
        let fresh = try JSONSerialization.jsonObject(with: VamoJSON.encoder().encode(created)) as? [String: Any]
        #expect(fresh?["validDays"] is NSNull && fresh?["durationMinutes"] is NSNull && fresh?["active"] as? Bool == true)
        #expect(fresh?["packageId"] == nil && fresh?["id"] == nil)
    }

    @Test func theSavedPackDecodesFromTheServersFullPackShape() throws {
        let full = try Self.pack(#"{"id":"pkg_a","providerId":"prv_1","name":"x","credits":3,"priceCents":9000,"processingFeeCents":300,"totalCents":9300,"validDays":null,"durationMinutes":null,"kinds":["group"],"active":false}"#)
        #expect(full.kinds == ["group"] && full.durationMinutes == nil && !full.active && Call<PackChangeInput, OwnPackage>.changePackage.operation == .changePackage)
    }

    @Test func publicRowsShowPerLessonTermsAndKeepTheFeeOut() throws {
        let json = #"{"id":"pkg_a","name":"5 flexible lessons","credits":5,"priceCents":57500,"processingFeeCents":1800,"totalCents":59300,"validDays":365,"durationMinutes":120,"kinds":["private","group"]}"#
        let pack = try JSONDecoder().decode(CreditPackage.self, from: Data(json.utf8))
        #expect(PackText.publicTerms(pack) == "120 min · use within 12 months · $115 a lesson" && PackText.publicSummary(pack) == "5 lessons · Private · Group")
        let group = try JSONDecoder().decode(CreditPackage.self, from: Data(#"{"id":"pkg_b","name":"g","credits":6,"priceCents":24000,"processingFeeCents":0,"totalCents":24000,"validDays":null,"durationMinutes":null,"kinds":["semi_private","group"]}"#.utf8))
        #expect(PackText.publicTerms(group) == "$40 a lesson" && PackText.publicSummary(group) == "6 lessons · Group")
        let hitting = try JSONDecoder().decode(CreditPackage.self, from: Data(#"{"id":"pkg_c","name":"h","credits":5,"priceCents":27500,"processingFeeCents":0,"totalCents":27500,"validDays":90,"durationMinutes":90,"kinds":["hitting"]}"#.utf8))
        #expect(PackText.publicTerms(hitting) == "90 min · use within 3 months · $55 a session" && PackText.publicSummary(hitting) == "5 sessions · Paid hitting")
    }

    @Test func kindWordsUseTheMockLabelsInCanonicalOrder() {
        #expect(PackKinds.words(["private"]) == "Private")
        #expect(PackKinds.words(["semi_private"]) == "Group · 2 players")
        #expect(PackKinds.words(["group"]) == "Group")
        #expect(PackKinds.words(["hitting"]) == "Paid hitting")
        #expect(PackKinds.words(["hitting", "private", "group", "semi_private"]) == "Private · Group · 2 players · Group · Paid hitting")
        #expect(PackKinds.words(["mystery"]) == "")
    }

    @Test func useWithinNamesTheEndOnlyWhenThereIsOne() {
        #expect(PackText.useWithin(days: 180) == "use within 6 months")
        #expect(PackText.useWithin(days: 45) == "use within 45 days")
        #expect(PackText.useWithin(days: nil) == nil)
    }

    @Test func useByLineDatesTheEndWithAYearOnlyPastDecember() {
        let iso = ISO8601DateFormatter()
        let dec25 = iso.date(from: "2026-12-25T10:00:00-08:00")!
        #expect(PackText.useByLine(kinds: ["private"], minutes: 60, validDays: 180, zone: "America/Los_Angeles", now: dec25) == "Private · 60 min each · Use by Jun 23, 2027.")
        let jul1 = iso.date(from: "2026-07-01T10:00:00-07:00")!
        #expect(PackText.useByLine(kinds: ["private"], minutes: 60, validDays: 30, zone: "America/Los_Angeles", now: jul1) == "Private · 60 min each · Use by Jul 31.")
        #expect(PackText.useByLine(kinds: ["private", "group"], minutes: 60, validDays: nil, zone: "America/Los_Angeles", now: jul1) == "Private/Group · 60 min each · No expiry.")
    }
}
