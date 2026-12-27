import Foundation
import Testing
@testable import VamoKit

struct BodyFieldsTests {
    struct Fields: Sendable {
        var always: Set<String> = []
        var whenSet: Set<String> = []
    }

    static func fields<Input: Encodable>(of input: Input) throws -> Fields {
        let sheet = Sheet()
        try input.encode(to: Recorder(sheet: sheet))
        sheet.fields.whenSet.subtract(sheet.fields.always)
        return sheet.fields
    }

    struct Sent: Sendable {
        let name: String
        let fields: @Sendable () throws -> Fields

        init(name: String, fields: @escaping @Sendable () throws -> Fields) {
            self.name = name
            self.fields = fields
        }

        init<I: Encodable & Sendable, O>(_ call: Call<I, O>, _ input: I) {
            let mine = call.operation
            name = Operation.all.first { $0.method == mine.method && $0.path == mine.path }?.name ?? mine.name
            fields = { try BodyFieldsTests.fields(of: input) }
        }
    }

    static let pack = PackSaveInput(id: "pkg_1", name: "Five lessons", credits: 5, priceCents: 40_000, validDays: nil, durationMinutes: nil, kinds: ["private"], active: true)
    static let offering = OfferingInput(kind: "group", title: "Clinic", description: nil, discipline: nil, audience: "adults", capacity: 8, priceCents: 4000,
                                        methods: ["cash"], cardTiming: nil, acceptsCredits: false, levelSystem: nil, levelMin: nil, levelMax: nil, visibility: "public",
                                        courtId: nil, locationName: nil, locationNote: nil, startDate: "2027-01-05", startTime: "18:00", durationMinutes: 60, slotsPerDay: 1,
                                        repeatWeekdays: nil, repeatEveryWeeks: 1, endDate: nil)

    static let secondInputs: [Sent] = [
        Sent(.addPackage, PackCreateInput(pack)),
        Sent(.changePackage, PackChangeInput(pack)),
        Sent(.admitWaitlisted, AdmitWaitlistInput(bookingId: "b", requestId: "r")),
        Sent(.markBookingPaid, UpdateAnswerInput(bookingId: "b")),
        Sent(.cancelBooking, UpdateAnswerInput(bookingId: "b")),
        Sent(.changeCourt, CourtInput(name: "Court 1", address: nil, notes: nil, bookingUrl: nil, bookingNote: nil, id: "crt_1")),
        Sent(.updateOffering, offering),
        Sent(.updateOfferingChat, ChatModeInput(offeringId: "off_1")),
        Sent(.moveOffering, OfferingMoveInput(offeringId: "off_1")),
        Sent(.previewMoveOffering, OfferingMoveInput(offeringId: "off_1")),
        Sent(.removeRegistration, RemoveRegistrationInput(registrationId: "reg_1", refund: "none")),
        Sent(.setMyPhoto, PhotoSetInput(image: "i")),
        Sent(.updateAccount, AboutMeInput(aboutMe: nil)),
        Sent(.updateAccount, AccountUpdateInput(displayName: "Alex", notifyEmail: true, notifySms: false, notifyPush: true)),
        Sent(.updateCoachSettings, CoachRateInput(field: "ratePrivateCents", cents: 9000)),
        Sent(.updatePayMethods, PayHowUpdateInput(venmoHandle: nil, zelleContact: nil)),
        Sent(.updatePlayer, PlayerProfilePatch(playerId: "ply_1", field: .displayName, text: "Maya")),
        Sent(.coachMoveNow, CoachMoveSendInput(wish: MoveWish(scope: "session", date: "2026-12-10", startTime: "17:00"), version: "v")),
        Sent(.coachMoveNowOpen, CoachMoveNowOpenInput(changeId: "c", version: "v", seenAnswered: 1)),
        Sent(.dayMovePreview, DayMovePreviewInput(eventId: "e", dayId: "d", wish: DayMoveWish())),
        Sent(.dayMoveAsk, DayMoveSendInput(eventId: "e", dayId: "d", wish: DayMoveWish(), version: "v")),
        Sent(.dayMoveNow, DayMoveSendInput(eventId: "e", dayId: "d", wish: DayMoveWish(), version: "v")),
        Sent(.authorizeSyncConnection, SyncAuthorizeInput(.google)),
        Sent(.chooseSyncCalendar, SyncChooseInput(.google, calendar: "c")),
        Sent(.claimSyncGrant, SyncGrantInput(.google, grant: "g")),
    ]

    static let refusedAndLeftEmpty: [String: Set<String>] = [
        "addCertification": ["certificationId"],
        "addCourt": ["courtId"],
        "addPackage": ["id"],
        "admitBooking": ["token", "allInSeries"],
        "approveBooking": ["token", "allInSeries"],
        "cancelRegistration": ["playerIds", "reasonKey", "note"],
        "cancelRegistrationDay": ["playerIds"],
        "changeRegistrationPaid": ["bookingId"],
        "createEvent": ["eventId"],
        "createOffering": ["offeringId"],
        "declineRegistrationInvite": ["playerIds", "reasonKey", "note"],
        "markRegistrationPaid": ["bookingId"],
        "moveCoachNow": ["ifDeclined"],
        "moveOffering": ["forPlayerId", "forPhone", "forName", "lessonRequestId", "kind"],
        "previewCancelRegistrationDays": ["version", "reasonKey", "note"],
        "previewCancelRegistrations": ["version", "reasonKey", "note"],
        "previewEventUpdate": ["kind", "waiverBody"],
        "previewMoveOffering": ["forPlayerId", "forPhone", "forName", "lessonRequestId", "kind"],
        "setMyPhoto": ["playerId"],
        "updateEvent": ["kind", "waiverBody"],
        "updateOffering": ["forPlayerId", "forPhone", "forName", "lessonRequestId", "kind"],
    ]

    static let demandedAndOptional: [String: Set<String>] = [
        "createOffering": ["kind"],
        "removeFromWaitlist": ["version"],
        "setEventAttendance": ["status"],
    ]

    @Test func noInputCanSendAFieldTheServerRefuses() throws {
        var refused: [String: Set<String>] = [:]
        var loose: [String: Set<String>] = [:]
        let first = V1DriftTests.probes.sorted { $0.key < $1.key }.map { Sent(name: $0.key, fields: $0.value.fields) }
        for sent in first + Self.secondInputs {
            let operation = try #require(Operation.all.first { $0.name == sent.name }, "no operation \(sent.name)")
            let entry = try #require(V1DriftTests.manifest.operations.first { $0.name == sent.name }, "no manifest for \(sent.name)")
            guard operation.hasBody else { continue }
            let fields = try sent.fields()
            var elsewhere = Set(operation.pathFields + operation.queryFields)
            if operation.headerFields.contains("token") { elsewhere.insert("token") }
            if operation.idempotent { elsewhere.insert("requestId") }
            let body = entry.fields.filter { $0.place == "body" }
            let unknown = fields.always.union(fields.whenSet).subtracting(elsewhere).subtracting(body.map(\.name))
            #expect(unknown.isDisjoint(with: fields.always), "\(sent.name) always sends \(unknown.intersection(fields.always).sorted()), the server refuses that")
            let demanded = Set(body.filter(\.required).map(\.name))
            #expect(demanded.isSubset(of: fields.always.union(fields.whenSet)), "\(sent.name) never sends \(demanded.subtracting(fields.always.union(fields.whenSet)).sorted())")
            if !unknown.isEmpty { refused[sent.name, default: []].formUnion(unknown) }
            let optional = demanded.intersection(fields.whenSet)
            if !optional.isEmpty { loose[sent.name, default: []].formUnion(optional) }
        }
        for name in Set(refused.keys).union(Self.refusedAndLeftEmpty.keys).sorted() {
            #expect(refused[name] == Self.refusedAndLeftEmpty[name], "\(name) can send a field the server refuses")
        }
        for name in Set(loose.keys).union(Self.demandedAndOptional.keys).sorted() {
            #expect(loose[name] == Self.demandedAndOptional[name], "\(name) can leave out a field the server demands")
        }
    }

    @Test func everyEmptyFieldIsSeen() throws {
        let fields = try Self.fields(of: BookingInput(bookingId: "b"))
        #expect(fields.always == ["bookingId"])
        #expect(fields.whenSet == ["token", "allInSeries"])
    }

    @Test func takingALessonRequestBackSendsOnlyItsVersion() throws {
        let sent = try JSONSerialization.jsonObject(with: VamoJSON.encoder().encode(LessonTakeBackInput(requestId: "r", version: "v"))) as? [String: String]
        #expect(sent == ["requestId": "r", "version": "v"])
    }
}

private final class Sheet {
    var fields = BodyFieldsTests.Fields()
}

private struct Recorder: Encoder {
    let sheet: Sheet
    var codingPath: [any CodingKey] { [] }
    var userInfo: [CodingUserInfoKey: Any] { [:] }
    func container<Key: CodingKey>(keyedBy type: Key.Type) -> KeyedEncodingContainer<Key> { KeyedEncodingContainer(Named<Key>(sheet: sheet)) }
    func unkeyedContainer() -> any UnkeyedEncodingContainer { Unnamed() }
    func singleValueContainer() -> any SingleValueEncodingContainer { Unnamed() }
}

private struct Named<Key: CodingKey>: KeyedEncodingContainerProtocol {
    let sheet: Sheet
    var codingPath: [any CodingKey] { [] }
    private func always(_ key: Key) { sheet.fields.always.insert(key.stringValue) }
    private func whenSet(_ key: Key) { sheet.fields.whenSet.insert(key.stringValue) }
    mutating func encodeNil(forKey key: Key) throws { always(key) }
    mutating func encode(_ value: Bool, forKey key: Key) throws { always(key) }
    mutating func encode(_ value: String, forKey key: Key) throws { always(key) }
    mutating func encode(_ value: Double, forKey key: Key) throws { always(key) }
    mutating func encode(_ value: Float, forKey key: Key) throws { always(key) }
    mutating func encode(_ value: Int, forKey key: Key) throws { always(key) }
    mutating func encode(_ value: Int8, forKey key: Key) throws { always(key) }
    mutating func encode(_ value: Int16, forKey key: Key) throws { always(key) }
    mutating func encode(_ value: Int32, forKey key: Key) throws { always(key) }
    mutating func encode(_ value: Int64, forKey key: Key) throws { always(key) }
    mutating func encode(_ value: UInt, forKey key: Key) throws { always(key) }
    mutating func encode(_ value: UInt8, forKey key: Key) throws { always(key) }
    mutating func encode(_ value: UInt16, forKey key: Key) throws { always(key) }
    mutating func encode(_ value: UInt32, forKey key: Key) throws { always(key) }
    mutating func encode(_ value: UInt64, forKey key: Key) throws { always(key) }
    mutating func encode<T: Encodable>(_ value: T, forKey key: Key) throws { always(key) }
    mutating func encodeIfPresent(_ value: Bool?, forKey key: Key) throws { whenSet(key) }
    mutating func encodeIfPresent(_ value: String?, forKey key: Key) throws { whenSet(key) }
    mutating func encodeIfPresent(_ value: Double?, forKey key: Key) throws { whenSet(key) }
    mutating func encodeIfPresent(_ value: Int?, forKey key: Key) throws { whenSet(key) }
    mutating func encodeIfPresent<T: Encodable>(_ value: T?, forKey key: Key) throws { whenSet(key) }
    mutating func nestedContainer<Inner: CodingKey>(keyedBy type: Inner.Type, forKey key: Key) -> KeyedEncodingContainer<Inner> {
        always(key)
        return KeyedEncodingContainer(Named<Inner>(sheet: Sheet()))
    }
    mutating func nestedUnkeyedContainer(forKey key: Key) -> any UnkeyedEncodingContainer {
        always(key)
        return Unnamed()
    }
    mutating func superEncoder() -> any Encoder { Recorder(sheet: Sheet()) }
    mutating func superEncoder(forKey key: Key) -> any Encoder {
        always(key)
        return Recorder(sheet: Sheet())
    }
}

private struct Unnamed: UnkeyedEncodingContainer, SingleValueEncodingContainer {
    var codingPath: [any CodingKey] { [] }
    var count: Int { 0 }
    mutating func encodeNil() throws {}
    mutating func encode(_ value: Bool) throws {}
    mutating func encode(_ value: String) throws {}
    mutating func encode(_ value: Double) throws {}
    mutating func encode(_ value: Float) throws {}
    mutating func encode(_ value: Int) throws {}
    mutating func encode(_ value: Int8) throws {}
    mutating func encode(_ value: Int16) throws {}
    mutating func encode(_ value: Int32) throws {}
    mutating func encode(_ value: Int64) throws {}
    mutating func encode(_ value: UInt) throws {}
    mutating func encode(_ value: UInt8) throws {}
    mutating func encode(_ value: UInt16) throws {}
    mutating func encode(_ value: UInt32) throws {}
    mutating func encode(_ value: UInt64) throws {}
    mutating func encode<T: Encodable>(_ value: T) throws {}
    mutating func nestedContainer<Inner: CodingKey>(keyedBy type: Inner.Type) -> KeyedEncodingContainer<Inner> { KeyedEncodingContainer(Named<Inner>(sheet: Sheet())) }
    mutating func nestedUnkeyedContainer() -> any UnkeyedEncodingContainer { Unnamed() }
    mutating func superEncoder() -> any Encoder { Recorder(sheet: Sheet()) }
}
