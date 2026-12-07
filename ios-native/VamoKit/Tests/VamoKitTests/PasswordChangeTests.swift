import Foundation
import Testing
@testable import VamoKit

struct PasswordChangeTests {
    @Test func aMismatchedConfirmationIsRefusedBeforeAnyRequest() {
        #expect(PasswordChange.failure(current: "old-pass", new: "new-pass-1", confirm: "new-pass-2", hasPassword: true) == .mismatch)
        #expect(PasswordChange.failure(current: "old-pass", new: "new-pass-1", confirm: "", hasPassword: true) == .mismatch)
        #expect(PasswordChange.failure(current: "old-pass", new: "new-pass-1", confirm: "NEW-PASS-1", hasPassword: true) == .mismatch)
        #expect(PasswordChange.failure(current: "old-pass", new: "new-pass-1", confirm: "new-pass-1", hasPassword: true) == nil)
        #expect(PasswordChange.mismatchMessage == "The passwords don’t match.")
    }

    @Test func theEightCharacterRuleIsUnchangedAndComesBeforeTheMismatch() {
        #expect(PasswordChange.failure(current: "old-pass", new: "short", confirm: "other", hasPassword: true) == .weak)
        #expect(PasswordChange.failure(current: "old-pass", new: "1234567", confirm: "1234567", hasPassword: true) == .weak)
        #expect(PasswordChange.failure(current: "old-pass", new: "12345678", confirm: "12345678", hasPassword: true) == nil)
        #expect(PasswordChange.minimumLength == 8)
    }

    @Test func theCurrentPasswordIsRequiredOnlyWhenTheAccountHasOne() {
        #expect(PasswordChange.failure(current: "", new: "new-pass-1", confirm: "new-pass-1", hasPassword: true) == .currentRequired)
        #expect(PasswordChange.failure(current: "", new: "new-pass-1", confirm: "new-pass-1", hasPassword: false) == nil, "the legacy no-password account has no Current field")
        #expect(PasswordChange.failure(current: "stale text", new: "new-pass-1", confirm: "new-pass-1", hasPassword: false) == nil)
    }

    @Test func theChangeButtonNeedsEveryVisibleFieldAndIsOffWhileSaving() {
        #expect(PasswordChange.canSubmit(current: "old", new: "n", confirm: "n", hasPassword: true, busy: false))
        #expect(!PasswordChange.canSubmit(current: "", new: "n", confirm: "n", hasPassword: true, busy: false))
        #expect(!PasswordChange.canSubmit(current: "old", new: "", confirm: "n", hasPassword: true, busy: false))
        #expect(!PasswordChange.canSubmit(current: "old", new: "n", confirm: "", hasPassword: true, busy: false))
        #expect(PasswordChange.canSubmit(current: "", new: "n", confirm: "n", hasPassword: false, busy: false))
        #expect(!PasswordChange.canSubmit(current: "old", new: "n", confirm: "n", hasPassword: true, busy: true))
    }

    @Test func theServerPayloadIsUnchangedAndNeverCarriesTheConfirmation() throws {
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.sortedKeys]
        let withCurrent = try encoder.encode(PasswordChange.input(current: "old-pass", new: "new-pass-1", hasPassword: true))
        #expect(String(decoding: withCurrent, as: UTF8.self) == #"{"currentPassword":"old-pass","password":"new-pass-1"}"#)
        let legacy = try encoder.encode(PasswordChange.input(current: "ignored", new: "new-pass-1", hasPassword: false))
        #expect(String(decoding: legacy, as: UTF8.self) == #"{"password":"new-pass-1"}"#)
        #expect(Command.accountSetPassword.name == "account.setPassword")
    }
}
