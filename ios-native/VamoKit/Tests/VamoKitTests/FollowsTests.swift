import Foundation
import Testing
@testable import VamoKit

struct FollowsTests {
    @Test func followResultDecodesServerShapeAndOldShape() throws {
        let full = try VamoJSON.decoder().decode(FollowResult.self, from: Data(#"{"following":true,"connected":true,"created":true}"#.utf8))
        #expect(full.following && full.connected && full.created == true)
        let old = try VamoJSON.decoder().decode(FollowResult.self, from: Data(#"{"following":true,"connected":false}"#.utf8))
        #expect(old.following && !old.connected && old.created == nil)
    }

    @Test func followInputsEncodeUserId() throws {
        let follow = try JSONSerialization.jsonObject(with: VamoJSON.encoder().encode(FollowPersonInput(userId: "u9"))) as? [String: Any] ?? [:]
        #expect(follow["userId"] as? String == "u9")
        let keyed = try JSONSerialization.jsonObject(with: VamoJSON.encoder().encode(FollowPersonInput(userId: "u9", requestId: "r1"))) as? [String: Any] ?? [:]
        #expect(keyed["requestId"] as? String == "r1")
        let unfollow = try JSONSerialization.jsonObject(with: VamoJSON.encoder().encode(UnfollowPersonInput(userId: "u9"))) as? [String: Any] ?? [:]
        #expect(unfollow["userId"] as? String == "u9")
    }

    @Test func followedPersonRowsDecode() throws {
        let following = try VamoJSON.decoder().decode(FollowedPerson.self, from: Data(#"{"userId":"u1","name":"Ann","username":"ann","photoUrl":null,"city":"Fremont","roleLabel":"Player","following":true,"followedBy":false,"connected":false}"#.utf8))
        #expect(following.id == "u1" && following.following && !following.followedBy && following.isNew == nil)
        let follower = try VamoJSON.decoder().decode(FollowedPerson.self, from: Data(#"{"userId":"u2","name":"Bo","username":null,"photoUrl":null,"city":null,"roleLabel":"Coach","following":false,"followedBy":true,"connected":false,"isNew":true}"#.utf8))
        #expect(!follower.following && follower.followedBy && follower.isNew == true && follower.username == nil)
        let bare = try VamoJSON.decoder().decode(FollowedPerson.self, from: Data(#"{"userId":"u3","name":"Cy","roleLabel":"Player","following":true,"followedBy":true,"connected":true}"#.utf8))
        #expect(bare.city == nil && bare.connected)
    }

    @Test func followPagesDecodeCursor() throws {
        let page = try VamoJSON.decoder().decode(Page<FollowedPerson>.self, from: Data(#"{"items":[],"nextCursor":"u9"}"#.utf8))
        #expect(page.items.isEmpty && page.nextCursor == "u9")
        let last = try VamoJSON.decoder().decode(Page<FollowedPerson>.self, from: Data(#"{"items":[],"nextCursor":null}"#.utf8))
        #expect(last.nextCursor == nil)
    }

    @Test func personProfileCarriesFollowStateAndCounts() throws {
        let old = try VamoJSON.decoder().decode(PlayerProfile.self, from: Data(#"{"userId":"u1","name":"Ann","username":"ann","photoUrl":null,"roleLabel":"Player","city":"Fremont","ratingText":null,"target":null,"aboutMe":null,"connection":null,"blocked":"none"}"#.utf8))
        #expect(old.follow == nil && old.followCounts == nil)
        let next = try VamoJSON.decoder().decode(PlayerProfile.self, from: Data(#"{"userId":"u1","name":"Ann","username":"ann","photoUrl":null,"roleLabel":"Player","city":null,"ratingText":null,"target":null,"follow":{"following":true,"followedBy":false,"connected":false},"followCounts":{"following":12,"followers":34}}"#.utf8))
        #expect(next.follow == DirectFollowState(following: true, followedBy: false, connected: false))
        #expect(next.followCounts == PersonFollowCounts(following: 12, followers: 34))
        let hidden = try VamoJSON.decoder().decode(PlayerProfile.self, from: Data(#"{"userId":"u1","name":"Ann","username":"ann","photoUrl":null,"roleLabel":"Player","city":null,"ratingText":null,"target":null,"follow":{"following":false,"followedBy":false,"connected":false},"followCounts":null}"#.utf8))
        #expect(hidden.followCounts == nil && hidden.follow != nil)
    }

    @Test func mePageCarriesFollowCounts() throws {
        let old = try VamoJSON.decoder().decode(MePage.self, from: Data(#"{"groups":[]}"#.utf8))
        #expect(old.groups.isEmpty && old.follow == nil)
        let next = try VamoJSON.decoder().decode(MePage.self, from: Data(#"{"groups":[],"follow":{"following":3,"followers":5,"connected":2,"newFollowers":1}}"#.utf8))
        #expect(next.follow == FollowCounts(following: 3, followers: 5, connected: 2, newFollowers: 1))
    }

    @Test func unfollowAndSeenAcceptEmpty204() throws {
        let unfollowed: Ignored = try APIClient.decode(Data(), status: 204, label: "unfollowPerson")
        let seen: Ignored = try APIClient.decode(Data(), status: 204, label: "markFollowersSeen")
        #expect(unfollowed == seen)
    }

    @Test func followRowText() {
        let person = FollowedPerson(userId: "u1", name: "Ann", username: "ann", photoUrl: nil, city: "Fremont", roleLabel: "Player", following: false, followedBy: true, connected: false, isNew: true)
        #expect(FollowText.detail(person) == "Player · Fremont")
        #expect(FollowText.isNew(person))
        let plain = FollowedPerson(userId: "u2", name: "Bo", username: nil, photoUrl: nil, city: nil, roleLabel: "Coach", following: true, followedBy: false, connected: false)
        #expect(FollowText.detail(plain) == "Coach" && !FollowText.isNew(plain))
    }
}
