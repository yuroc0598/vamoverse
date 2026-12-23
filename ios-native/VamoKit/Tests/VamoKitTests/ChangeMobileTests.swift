import Foundation
import Testing
@testable import VamoKit

struct ChangeMobileTests {
    static let now = Date(timeIntervalSince1970: 1_800_000_000)
    static let newPhone = "+14155550100"
    static let oldPhone = "+14155550111"

    static func fixedDate(_ text: String) -> Date { VamoJSON.parseDate(text)! }

    static func sent(phone: String = newPhone, resendIn: TimeInterval = 30, left: Int = 5) -> PhoneCodeSent {
        PhoneCodeSent(phone: phone, phoneText: "(415) 555-0100", expiresAt: now.addingTimeInterval(600), resendAt: now.addingTimeInterval(resendIn), attemptsLeft: left)
    }

    static func account(phone: String?) -> Account {
        let json = #"{"userId":"u1","email":null,"phone":\#(phone.map { "\"\($0)\"" } ?? "null"),"phoneText":"(415) 555-0100","displayName":"Dave Kim","username":null,"isAdmin":false,"adultConfirmed":true,"onboarded":true,"playerId":"p1","providerId":null,"hasPassword":true}"#
        return try! VamoJSON.decoder().decode(Account.self, from: Data(json.utf8))
    }

    static func verified(phone: String = newPhone) -> ChangeMobileVerified { ChangeMobileVerified(actor: account(phone: phone), phone: phone, phoneText: "(415) 555-0100") }

    static func error(_ status: Int, _ code: String, _ details: String) -> APIError {
        let body = Data(#"{"error":{"code":"\#(code)","message":"m","details":\#(details)}}"#.utf8)
        let decoded = try! JSONDecoder().decode(JSONValue.self, from: body)
        guard case .object(let root) = decoded, case .object(let error)? = root["error"] else { fatalError() }
        return APIError(code: code, message: "m", status: status, details: error["details"])
    }

    // MARK: wire

    @Test func theCommandsAreTheFinalNamesNotTheSignedOutIntents() {
        #expect(Call<ChangeMobileStartInput, PhoneCodeSent>.startPhoneChange.operation.name == "startPhoneChange")
        #expect(Call<ChangeMobileResendInput, PhoneCodeSent>.resendPhoneChangeCode.operation.name == "resendPhoneChangeCode")
        #expect(Call<ChangeMobileVerifyInput, ChangeMobileVerified>.finishPhoneChange.operation.name == "finishPhoneChange")
        for name in [Call<ChangeMobileStartInput, PhoneCodeSent>.startPhoneChange.operation.name, Call<ChangeMobileResendInput, PhoneCodeSent>.resendPhoneChangeCode.operation.name, Call<ChangeMobileVerifyInput, ChangeMobileVerified>.finishPhoneChange.operation.name] {
            #expect(!name.hasPrefix("auth."))
        }
    }

    @Test func theStartBodyOmitsAnAbsentPasswordAndCarriesAPresentOne() throws {
        let omitted = String(decoding: try VamoJSON.encoder().encode(ChangeMobileStartInput(phone: "415 555 0100")), as: UTF8.self)
        #expect(omitted.contains(#""phone":"415 555 0100""#) && !omitted.contains("currentPassword"))
        let carried = String(decoding: try VamoJSON.encoder().encode(ChangeMobileStartInput(phone: "415 555 0100", currentPassword: "pw")), as: UTF8.self)
        #expect(carried.contains(#""currentPassword":"pw""#))
        let resend = String(decoding: try VamoJSON.encoder().encode(ChangeMobileResendInput(phone: Self.newPhone)), as: UTF8.self)
        #expect(!resend.contains("currentPassword") && resend.contains(#""phone":"+14155550100""#))
        let verify = String(decoding: try VamoJSON.encoder().encode(ChangeMobileVerifyInput(phone: Self.newPhone, code: "123456")), as: UTF8.self)
        #expect(verify.contains(#""code":"123456""#) && verify.contains(#""phone":"+14155550100""#))
    }

    @Test func theVerifiedAnswerDecodesTheActorPhoneAndPhoneTextWithNoSession() throws {
        let json = #"{"actor":{"userId":"u1","phone":"+14155550100","phoneText":"(415) 555-0100","displayName":"Dave Kim","isAdmin":false,"adultConfirmed":true,"onboarded":true,"playerId":"p1"},"phone":"+14155550100","phoneText":"(415) 555-0100"}"#
        let verified = try VamoJSON.decoder().decode(ChangeMobileVerified.self, from: Data(json.utf8))
        #expect(verified.phone == "+14155550100" && verified.actor.phone == "+14155550100" && verified.phoneText == "(415) 555-0100")
        #expect(throws: Error.self) { try VamoJSON.decoder().decode(ChangeMobileVerified.self, from: Data(#"{"phone":"+14155550100"}"#.utf8)) }
    }

    // MARK: classification (contract section 15)

    private static let table: [(Int, String, String, String, ChangeMobileCommand, ChangeMobileFailure)] = [
        (400, "bad_request", #"{"reason":"invalid_phone","field":"phone"}"#, "invalid_phone", .start, .invalidPhone),
        (400, "bad_request", #"{"reason":"invalid_phone","field":"phone"}"#, "invalid_phone", .verify, .invalidPhone),
        (422, "invalid_input", #"{"reason":"invalid_phone","field":"phone"}"#, "invalid_phone", .start, .invalidPhone),
        (422, "invalid_input", #"{"reason":"phone_not_supported","field":"phone"}"#, "phone_not_supported", .resend, .phoneNotSupported),
        (422, "invalid_input", #"{"reason":"current_password_required","field":"currentPassword"}"#, "current_password_required", .start, .currentPasswordRequired),
        (422, "invalid_input", #"{"reason":"wrong_password","attemptsLeft":3,"field":"currentPassword"}"#, "wrong_password", .start, .wrongPassword(attemptsLeft: 3)),
        (422, "invalid_input", #"{"reason":"code_wrong","attemptsLeft":4,"field":"code"}"#, "code_wrong", .verify, .codeWrong(attemptsLeft: 4)),
        (422, "invalid_input", #"{"reason":"too_many_attempts","attemptsLeft":0,"field":"code"}"#, "too_many_attempts", .verify, .tooManyAttempts),
        (400, "bad_request", #"{"reason":"phone_not_supported","field":"phone"}"#, "phone_not_supported", .resend, .phoneNotSupported),
        (400, "bad_request", #"{"reason":"current_password_required","field":"currentPassword"}"#, "current_password_required", .start, .currentPasswordRequired),
        (400, "bad_request", #"{"reason":"wrong_password","attemptsLeft":3,"field":"currentPassword"}"#, "wrong_password", .start, .wrongPassword(attemptsLeft: 3)),
        (400, "bad_request", #"{"reason":"wrong_password","field":"currentPassword"}"#, "wrong_password", .start, .wrongPassword(attemptsLeft: nil)),
        (403, "forbidden", #"{"reason":"reauth_required"}"#, "reauth_required", .start, .reauthRequired),
        (403, "forbidden", #"{"reason":"reauth_required"}"#, "reauth_required", .verify, .reauthRequired),
        (429, "rate_limited", #"{"reason":"rate_limited","retryAt":"2027-01-15T08:00:00.000Z"}"#, "rate_limited", .start, .rateLimited(retryAt: VamoJSON.parseDate("2027-01-15T08:00:00.000Z"))),
        (429, "rate_limited", #"{"reason":"resend_too_soon","resendAt":"2027-01-15T08:00:30.000Z"}"#, "resend_too_soon", .resend, .resendTooSoon(resendAt: VamoJSON.parseDate("2027-01-15T08:00:30.000Z"))),
        (429, "rate_limited", #"{"reason":"code_locked","retryAt":"2027-01-16T08:00:00.000Z"}"#, "code_locked", .verify, .locked(retryAt: VamoJSON.parseDate("2027-01-16T08:00:00.000Z"))),
        (429, "rate_limited", #"{"reason":"code_locked","retryAt":"2027-01-16T08:00:00.000Z"}"#, "code_locked", .start, .locked(retryAt: VamoJSON.parseDate("2027-01-16T08:00:00.000Z"))),
        (429, "rate_limited", #"{"reason":"code_locked","retryAt":"2027-01-16T08:00:00.000Z"}"#, "code_locked", .resend, .locked(retryAt: VamoJSON.parseDate("2027-01-16T08:00:00.000Z"))),
        (503, "unavailable", #"{"reason":"auth_unavailable"}"#, "auth_unavailable", .start, .unavailable(retryAt: nil)),
        (503, "unavailable", #"{"reason":"auth_unavailable","retryAt":"2027-01-15T09:00:00.000Z"}"#, "auth_unavailable", .resend, .unavailable(retryAt: VamoJSON.parseDate("2027-01-15T09:00:00.000Z"))),
        (400, "bad_request", #"{"reason":"code_wrong","attemptsLeft":4,"field":"code"}"#, "code_wrong", .verify, .codeWrong(attemptsLeft: 4)),
        (400, "bad_request", #"{"reason":"too_many_attempts"}"#, "too_many_attempts", .verify, .tooManyAttempts),
        (400, "bad_request", #"{"reason":"too_many_attempts","attemptsLeft":0,"field":"code"}"#, "too_many_attempts", .verify, .tooManyAttempts),
        (400, "bad_request", #"{"reason":"code_expired"}"#, "code_expired", .verify, .codeExpired),
        (400, "bad_request", #"{"reason":"code_expired"}"#, "code_expired", .resend, .codeExpired),
        (400, "bad_request", #"{"reason":"no_code"}"#, "no_code", .verify, .noCode),
        (400, "bad_request", #"{"reason":"no_code"}"#, "no_code", .resend, .noCode),
        (409, "conflict", #"{"reason":"phone_changed"}"#, "phone_changed", .verify, .phoneChanged),
    ]

    @Test(arguments: 0..<29) func everyContractRowIsClassifiedExactly(_ index: Int) {
        let row = Self.table[index]
        let failure = ChangeMobile.failure(of: Self.error(row.0, row.1, row.2), for: row.4)
        #expect(failure == row.5, "\(row.3)")
        #expect(failure.isDefinite)
    }

    @Test func aReasonOutsideItsCommandOrStatusOrCodeIsUnknownNeverDefinite() {
        // wrong_password is a Start answer only; code_wrong a Verify answer only; code_locked a Verify answer only; rate_limited never at Verify.
        #expect(ChangeMobile.failure(of: Self.error(400, "bad_request", #"{"reason":"wrong_password"}"#), for: .verify) == .unknown)
        #expect(ChangeMobile.failure(of: Self.error(400, "bad_request", #"{"reason":"code_wrong"}"#), for: .start) == .unknown)
        #expect(ChangeMobile.failure(of: Self.error(429, "rate_limited", #"{"reason":"rate_limited"}"#), for: .verify) == .unknown)
        #expect(ChangeMobile.failure(of: Self.error(409, "conflict", #"{"reason":"phone_changed"}"#), for: .start) == .unknown)
        // right reason with a wrong status or error code
        #expect(ChangeMobile.failure(of: Self.error(500, "bad_request", #"{"reason":"code_wrong"}"#), for: .verify) == .unknown)
        #expect(ChangeMobile.failure(of: Self.error(400, "internal", #"{"reason":"code_wrong"}"#), for: .verify) == .unknown)
        // the withdrawn same_number reason and any unrecognised reason
        #expect(ChangeMobile.failure(of: Self.error(400, "bad_request", #"{"reason":"same_number","field":"phone"}"#), for: .start) == .unknown)
        #expect(ChangeMobile.failure(of: Self.error(400, "bad_request", #"{"reason":"something_new"}"#), for: .start) == .unknown)
    }

    @Test func serverErrorsOtherThanTheUniform503NetworkFailuresAndDecodeFailuresAreUnknown() {
        for status in [500, 502, 504] { #expect(ChangeMobile.failure(of: APIError(code: "internal", message: "m", status: status), for: .verify) == .unknown) }
        #expect(ChangeMobile.failure(of: APIError(code: "network", message: "m", status: 0), for: .start) == .unknown)
        #expect(ChangeMobile.failure(of: APIError(code: "decoding", message: "m", status: 200), for: .verify) == .unknown)
        #expect(ChangeMobile.failure(of: Self.error(503, "unavailable", "null"), for: .start) == .unknown, "a 503 without the uniform reason stays ambiguous")
        #expect(!ChangeMobileFailure.unknown.isDefinite && !ChangeMobileFailure.unauthorized.isDefinite && !ChangeMobileFailure.superseded.isDefinite)
    }

    @Test func anyUnauthorizedAnswerIsTheSessionPathAndASupersededAnswerIsNeverShown() {
        for command in [ChangeMobileCommand.start, .resend, .verify] {
            #expect(ChangeMobile.failure(of: Self.error(401, "unauthorized", #"{"reason":"session_expired"}"#), for: command) == .unauthorized)
            #expect(ChangeMobile.failure(of: .superseded, for: command) == .superseded)
        }
    }

    @Test func aMalformedCountOrDateDetailIsDroppedNotTrusted() {
        #expect(ChangeMobile.failure(of: Self.error(400, "bad_request", #"{"reason":"code_wrong","attemptsLeft":-1}"#), for: .verify) == .codeWrong(attemptsLeft: nil))
        #expect(ChangeMobile.failure(of: Self.error(400, "bad_request", #"{"reason":"code_wrong","attemptsLeft":2.5}"#), for: .verify) == .codeWrong(attemptsLeft: nil))
        #expect(ChangeMobile.failure(of: Self.error(400, "bad_request", #"{"reason":"code_wrong","attemptsLeft":"3"}"#), for: .verify) == .codeWrong(attemptsLeft: nil))
        #expect(ChangeMobile.failure(of: Self.error(429, "rate_limited", #"{"reason":"rate_limited","retryAt":"soon"}"#), for: .start) == .rateLimited(retryAt: nil))
    }

    @Test func theNewCodeFailuresAreExactlyTheThreeTheContractNames() {
        let needing: [ChangeMobileFailure] = [.tooManyAttempts, .codeExpired, .noCode]
        let others: [ChangeMobileFailure] = [.codeWrong(attemptsLeft: 1), .locked(retryAt: nil), .phoneChanged, .reauthRequired, .unknown]
        let allNeed = needing.map { $0.needsNewCode }.allSatisfy { $0 }
        let noneNeed = others.map { $0.needsNewCode }.allSatisfy { !$0 }
        #expect(allNeed && noneNeed)
    }
}
