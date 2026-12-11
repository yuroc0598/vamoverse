import Foundation
import Testing
@testable import VamoKit

struct GroupMemberTapTests {
    private func member(_ label: String = "Alex Rivera", me: Bool = false, coach: Bool = false, shownAs: String = "real", photo: String? = nil, profile: ChatProfileTarget? = .provider(slug: "alex-rivera")) -> GroupDetailsMember {
        GroupDetailsMember(label: label, photoUrl: photo, me: me, coach: coach, shownAs: shownAs, profile: profile)
    }

    private func decode(_ object: [String: Any]) throws -> GroupDetailsMember {
        try VamoJSON.decoder().decode(GroupDetailsMember.self, from: JSONSerialization.data(withJSONObject: object))
    }

    private func wire(_ label: String = "Alex Rivera", shownAs: String = "real", profile: Any = NSNull(), me: Bool = false, coach: Bool = false) throws -> GroupDetailsMember {
        try decode(["label": label, "photoUrl": NSNull(), "me": me, "coach": coach, "shownAs": shownAs, "profile": profile])
    }

    @Test func theServerProfileShapeDecodesToTheTypedTarget() throws {
        #expect(try wire(profile: ["type": "provider", "slug": "alex-rivera"]).profile == .provider(slug: "alex-rivera"))
        #expect(try wire(profile: ["type": "person", "playerId": "ply_1"]).profile == .person(playerId: "ply_1"))
        #expect(try wire().profile == nil)
        #expect(try decode(["label": "Alex Rivera", "photoUrl": NSNull(), "me": false, "coach": true, "shownAs": "real"]).profile == nil)
    }

    @Test func malformedTargetsDecodeButNeverBecomeATarget() throws {
        for bad in [["type": "provider"], ["type": "person"], ["type": "provider", "slug": 5], ["type": "family", "playerId": "p"], ["type": "crew", "slug": "x"], [:]] {
            #expect(try wire(profile: bad).profile == nil, "\(bad)")
        }
        for bad: Any in ["alex-rivera", [], NSNull()] {
            #expect(try wire(profile: bad).profile == nil, "\(bad)")
        }
        #expect(try wire(profile: ["type": "provider", "slug": "alex-rivera", "extra": 1]).profile == .provider(slug: "alex-rivera"))
    }

    @Test func aRealMemberWithASupportedProviderTargetOpensTheExistingProfile() {
        #expect(GroupMemberTap.action(for: member()) == .provider(slug: "alex-rivera"))
        #expect(GroupMemberTap.isTappable(member()))
        #expect(GroupMemberTap.action(for: member("Sam Rivera", coach: true, profile: .provider(slug: "sam-rivera"))) == .provider(slug: "sam-rivera"))
    }

    @Test func anExplicitAliasOpensOnlyTheNicknameCardWithItsOwnNameAndNoProfileOrPhoto() {
        #expect(GroupMemberTap.action(for: member("  Bold Heron ", shownAs: "alias", profile: nil)) == .aliasCard(name: "Bold Heron"))
        #expect(GroupMemberTap.action(for: member("Bold Heron", shownAs: "alias", photo: "/api/photos/x", profile: .provider(slug: "alex-rivera"))) == .aliasCard(name: "Bold Heron"))
        #expect(GroupMemberTap.isTappable(member("Bold Heron", shownAs: "alias", profile: nil)))
        #expect(GroupMemberTap.action(for: member("   ", shownAs: "alias", profile: nil)) == .inert)
    }

    @Test func personTargetsMissingTargetsUnsafeSlugsAndUnknownPresentationsStayInert() {
        #expect(GroupMemberTap.action(for: member("Maya Chen", profile: .person(playerId: "ply_1"))) == .inert)
        #expect(GroupMemberTap.action(for: member("Maya Chen", profile: nil)) == .inert)
        #expect(GroupMemberTap.action(for: member("Maya Chen", profile: .provider(slug: "../crew"))) == .inert)
        #expect(GroupMemberTap.action(for: member("Maya Chen", profile: .provider(slug: "Alex-Rivera"))) == .inert)
        #expect(GroupMemberTap.action(for: member("Maya Chen", shownAs: "future", profile: .provider(slug: "alex-rivera"))) == .inert)
        #expect(GroupMemberTap.action(for: member("Maya Chen", shownAs: "", profile: .provider(slug: "alex-rivera"))) == .inert)
        #expect(!GroupMemberTap.isTappable(member("Maya Chen", profile: .person(playerId: "ply_1"))))
    }

    @Test func theViewersOwnRowStaysInertEvenWithARealTarget() {
        #expect(GroupMemberTap.action(for: member("Maya Chen", me: true, profile: .provider(slug: "maya-chen"))) == .inert)
        #expect(GroupMemberTap.action(for: member("Bold Heron", me: true, shownAs: "alias", profile: nil)) == .inert)
        #expect(!GroupMemberTap.isTappable(member("Maya Chen", me: true)))
    }

    @Test func theTapLabelNamesTheTrimmedMember() {
        #expect(GroupMemberTap.openLabel(for: member("  Alex Rivera ")) == "Open profile: Alex Rivera")
        #expect(GroupMemberTap.openLabel(for: member("Bold Heron", shownAs: "alias", profile: nil)) == "Open profile: Bold Heron")
    }
}
