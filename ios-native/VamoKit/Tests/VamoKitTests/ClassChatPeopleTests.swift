import Foundation
import Testing
@testable import VamoKit

struct ClassChatPeopleTests {
    @Test func theParentLineStaysParentForOneChild() {
        #expect(ClassChatPeople.parentLine([]) == nil)
        #expect(ClassChatPeople.parentLine(["Max"]) == "Max’s parent")
        #expect(ClassChatPeople.parentLine(["Max", "Leo"]) == "parent of Max and Leo")
        #expect(ClassChatPeople.parentLine(["  "]) == nil)
    }

    @Test func theCoachCannotRemoveThemselves() {
        let members = [
            ClassChatMember(label: "Alex Rivera", me: true, coach: true),
            ClassChatMember(ref: "r1", label: "Maya Chen", username: "maya"),
            ClassChatMember(ref: "r2", label: "Dave Kim", username: "dave"),
        ]
        #expect(ClassChatPeople.removable(members).map(\.label) == ["Maya Chen", "Dave Kim"])
    }

    @Test func theCandidatesSkipMembersAndSelf() {
        let members = [
            ClassChatMember(label: "Alex Rivera", me: true, coach: true),
            ClassChatMember(ref: "r1", label: "Maya Chen", username: "Maya"),
        ]
        let people = [
            AdultGroupPerson(userId: "u1", name: "Maya Chen", username: "maya"),
            AdultGroupPerson(userId: "u2", name: "Dave Kim", username: "dave"),
            AdultGroupPerson(userId: "me", name: "Alex Rivera", username: "alex"),
        ]
        #expect(ClassChatPeople.candidates(people, members: members, me: "me").map(\.userId) == ["u2"])
    }

    @Test func theRemoveQuestionKeepsTheBooking() {
        #expect(ClassChatPeopleCopy.removeTitle("Maya") == "Remove Maya from this chat?")
        #expect(ClassChatPeopleCopy.removeMessage("Maya", classTitle: "3.5 Doubles Clinic") == "This removes Maya from 3.5 Doubles Clinic, not their booking. The event roster stays unchanged.")
    }
}
