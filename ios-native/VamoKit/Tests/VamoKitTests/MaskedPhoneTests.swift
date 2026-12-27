import Testing
@testable import VamoKit

struct MaskedPhoneTests {
    @Test func masksTheMiddleOfANorthAmericanNumber() {
        #expect(PasswordStepUp.maskedPhone("(415) 555-0103") == "(415) •••-0103")
    }

    @Test func leavesAnythingElseAlone() {
        #expect(PasswordStepUp.maskedPhone("your phone") == "your phone")
        #expect(PasswordStepUp.maskedPhone(nil) == nil)
        #expect(PasswordStepUp.maskedPhone("") == nil)
    }
}
