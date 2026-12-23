import Foundation
import Testing
@testable import VamoKit

struct AccountFieldsTests {
    @Test func aNameIsSavedOnlyWhenItChangesAndIsValid() {
        #expect(AccountFields.name("Dave Kim", saved: "Dave Kim") == .unchanged)
        #expect(AccountFields.name("  Dave Kim  ", saved: "Dave Kim") == .unchanged)
        #expect(AccountFields.name("David Kim", saved: "Dave Kim") == .save("David Kim"))
        #expect(AccountFields.name("   ", saved: "Dave Kim") == .invalid(AccountFields.nameRequired))
        #expect(AccountFields.name(String(repeating: "a", count: 81), saved: "Dave Kim") == .invalid(AccountFields.nameTooLong))
        #expect(AccountFields.name(String(repeating: "a", count: 80), saved: "Dave Kim") == .save(String(repeating: "a", count: 80)))
    }

    @Test func aUsernameFollowsTheServerRule() {
        #expect(AccountFields.username("dave", saved: "dave") == .unchanged)
        #expect(AccountFields.username("@Dave", saved: "dave") == .unchanged)
        #expect(AccountFields.username("@Dave_K", saved: "dave") == .save("dave_k"))
        #expect(AccountFields.username("ab", saved: "dave") == .invalid(AccountFields.usernameRule))
        #expect(AccountFields.username(String(repeating: "a", count: 21), saved: "dave") == .invalid(AccountFields.usernameRule))
        #expect(AccountFields.username("da ve", saved: "dave") == .invalid(AccountFields.usernameRule))
        #expect(AccountFields.username("dave!", saved: "dave") == .invalid(AccountFields.usernameRule))
        #expect(AccountFields.username("dá·ve", saved: "dave") == .invalid(AccountFields.usernameRule))
        #expect(AccountFields.username("dave.k_1", saved: "dave") == .save("dave.k_1"))
    }

    @Test func anEmailIsSetClearedOrRefusedBeforeAnyWrite() {
        #expect(AccountFields.email("", saved: nil) == .unchanged)
        #expect(AccountFields.email("a@b.co", saved: "a@b.co") == .unchanged)
        #expect(AccountFields.email(" a@b.co ", saved: "a@b.co") == .unchanged)
        #expect(AccountFields.email("new@b.co", saved: "a@b.co") == .save(.set("new@b.co")))
        #expect(AccountFields.email("new@b.co", saved: nil) == .save(.set("new@b.co")))
        #expect(AccountFields.email("", saved: "a@b.co") == .save(.clear))
        for bad in ["a", "a@", "@b.co", "a@b", "a b@c.co", "a@@b.co", "a@b..co", "a@b.", String(repeating: "a", count: 200) + "@b.co"] {
            #expect(AccountFields.email(bad, saved: nil) == .invalid(AccountFields.emailRule), "\(bad)")
        }
    }

    private static func encoded(_ input: AccountPatchInput) throws -> NSDictionary {
        try #require(try JSONSerialization.jsonObject(with: JSONEncoder().encode(input)) as? NSDictionary)
    }

    @Test func eachSwitchSendsOnlyItsOwnKeyAndTheEmailChangeIsSparse() throws {
        #expect(try Self.encoded(AccountFields.notificationPatch(email: true)) == ["notifyEmail": true] as NSDictionary)
        #expect(try Self.encoded(AccountFields.notificationPatch(sms: false)) == ["notifySms": false] as NSDictionary)
        #expect(try Self.encoded(AccountFields.notificationPatch(push: true)) == ["notifyPush": true] as NSDictionary)
        #expect(try Self.encoded(AccountPatchInput(email: .set("a@b.co"))) == ["email": "a@b.co"] as NSDictionary)
        #expect(try Self.encoded(AccountPatchInput(email: .clear)) == ["email": NSNull()] as NSDictionary)
        #expect(try Self.encoded(AccountFields.emailClearPatch(notifyEmail: true)) == ["email": NSNull(), "notifyEmail": false] as NSDictionary)
        #expect(try Self.encoded(AccountFields.emailClearPatch(notifyEmail: false)) == ["email": NSNull()] as NSDictionary)
        #expect(try Self.encoded(AccountPatchInput(displayName: "Dave", username: "dave")) == ["displayName": "Dave", "username": "dave"] as NSDictionary)
        #expect(try Self.encoded(AccountPatchInput()).count == 0)
    }

    @Test func accountUpdateInputIsUntouchedAndBothCommandsAreStillAccountUpdate() throws {
        #expect(Call<AccountPatchInput, Ignored>.updateAccount.operation.name == "updateAccount")
        #expect(Call<AccountUpdateInput, Ignored>.updateAccount.operation.name == "updateAccount")
        let data = try JSONEncoder().encode(AccountUpdateInput(displayName: "Dave", notifyEmail: true, notifySms: false, notifyPush: true))
        #expect(try #require(try JSONSerialization.jsonObject(with: data) as? NSDictionary) == ["displayName": "Dave", "notifyEmail": true, "notifySms": false, "notifyPush": true] as NSDictionary)
    }

    @Test func aCityIsTrimmedSetOrClearedAndCappedLikeTheServer() {
        #expect(AccountFields.city("", saved: nil) == .unchanged)
        #expect(AccountFields.city("  Fremont ", saved: "Fremont") == .unchanged)
        #expect(AccountFields.city("San Jose", saved: "Fremont") == .save(.set("San Jose")))
        #expect(AccountFields.city("San Jose", saved: nil) == .save(.set("San Jose")))
        #expect(AccountFields.city("   ", saved: "Fremont") == .save(.clear))
        #expect(AccountFields.city(String(repeating: "a", count: 80), saved: nil) == .save(.set(String(repeating: "a", count: 80))))
        #expect(AccountFields.city(String(repeating: "a", count: 81), saved: nil) == .invalid(AccountFields.cityTooLong))
    }

    @Test func theCityPatchIsSparseAndAClearIsAnExplicitNull() throws {
        #expect(try Self.encoded(AccountPatchInput(city: .set("Fremont"))) == ["city": "Fremont"] as NSDictionary)
        #expect(try Self.encoded(AccountPatchInput(city: .clear)) == ["city": NSNull()] as NSDictionary)
        #expect(try Self.encoded(AccountPatchInput(displayName: "Dave", city: .keep)) == ["displayName": "Dave"] as NSDictionary)
    }

    @Test func theNormalizedFormsMatchWhatEachFieldIsSavedAs() {
        #expect(AccountFields.normalizedName("  Dave Kim \n") == "Dave Kim")
        #expect(AccountFields.normalizedUsername(" @Dave_K ") == "dave_k")
        #expect(AccountFields.normalizedCity(" Fremont ") == "Fremont")
        #expect(AccountFields.normalizedEmail(" a@b.co ") == "a@b.co")
    }

    @Test func anEmailIsComparedAndSentTheWayTheServerStoresItTrimmedAndLowercased() {
        #expect(AccountFields.normalizedEmail("  Dave@Example.COM \n") == "dave@example.com")
        #expect(AccountFields.email("Dave@Example.com", saved: "dave@example.com") == .unchanged)
        #expect(AccountFields.email(" DAVE@EXAMPLE.COM ", saved: "Dave@Example.com") == .unchanged, "a legacy mixed-case saved value is not a change")
        #expect(AccountFields.email("Dave@Example.com", saved: nil) == .save(.set("dave@example.com")))
        #expect(AccountFields.email("NEW@B.co", saved: "a@b.co") == .save(.set("new@b.co")))
        #expect(AccountFields.email("", saved: "Dave@Example.com") == .save(.clear))
        #expect(AccountFields.email("Not An Email", saved: nil) == .invalid(AccountFields.emailRule))
    }
}
