import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

const profile = readFileSync('ios-native/Vamoverse/PlayerProfileScreen.swift', 'utf8')
const buttons = readFileSync('ios-native/Vamoverse/FollowButtons.swift', 'utf8')
const kit = readFileSync('ios-native/VamoKit/Sources/VamoKit/PlayersFind.swift', 'utf8')

describe('profile Follow / Following (87, 177)', () => {
  it('the profile decodes the server follow state and counts', () => {
    expect(kit).toContain('public let follow: DirectFollowState?')
    expect(kit).toContain('public let followCounts: PersonFollowCounts?')
  })
  it('strangers get Follow, followers get Follow back, both update in place with toasts', () => {
    expect(buttons).toContain('Text(pair == .followedBy ? "Follow back" : "Follow")')
    expect(buttons).toContain('.followPerson, FollowPersonInput(userId: userId)')
    expect(buttons).toContain('"You follow \\(first). When \\(first) follows you back, you’re connected."')
    expect(buttons).toContain('"You and \\(first) are connected."')
    expect(profile).toContain('PairFollowButton(follow: $follow, userId: profile.userId')
    expect(profile).toContain('identifier: "player.follow"')
    expect(buttons).toContain('.accessibilityIdentifier(identifier)')
  })
  it('Following unfollows at once, Connected asks first with the 3-message note', () => {
    expect(buttons).toContain('if pair == .connected { confirmUnfollow = true } else { Task { await unfollow() } }')
    expect(buttons).toContain('.unfollowPerson, UnfollowPersonInput(userId: userId)')
    expect(buttons).toContain('"You don’t follow \\(first) any more."')
    expect(buttons).toContain('FollowActionText.unfollowTitle(first)')
    expect(buttons).toContain('"You won’t be connected any more. After that, each of you can send the other at most 3 messages. Bookings stay."')
    expect(buttons).toContain('Button("Unfollow", role: .destructive)')
  })
  it('profiles keep Message, opening the 1:1 thread by userId', () => {
    expect(profile).toContain('.accessibilityIdentifier("player.message")')
    expect(profile).toContain('try await session.api.run(.startThread, StartThreadInput(userId: profile.userId))')
    expect(profile).toContain('navigator.open(.conversation(id: started.threadId), isProvider: session.account?.isProvider ?? false)')
  })
  it('shows the two counts without opening the lists', () => {
    expect(profile).toContain('FollowCountsLine(counts: counts)')
    expect(profile).not.toContain('followList(tab:')
  })
  it('passes hidden counts as nil so the line hides instead of zeroing', () => {
    expect(profile).toContain('private var counts: PersonFollowCounts?')
    expect(profile).toContain('guard let base = profile.followCounts else { return nil }')
    expect(profile).not.toContain('PersonFollowCounts(following: 0, followers: 0)')
  })
  it('signed-out visitors get sign in with a way back, never a spinner', () => {
    expect(profile).toContain('if session.account == nil {')
    expect(profile).toContain('"Sign in to see this profile."')
    expect(profile).toContain('Resume(link: .player(userId: userId))')
    expect(profile).toContain('.accessibilityIdentifier("player.signIn")')
  })
})

describe('person profile empty intro (77-8)', () => {
  it('shows nothing between the numbers and the labels when there is no intro', () => {
    expect(profile).not.toContain('No intro yet')
    expect(profile).not.toContain('player.noIntro')
    expect(profile).toContain('if let about = AboutMe.shown(profile.aboutMe)')
  })

  it('shows a white photo circle like Me', () => {
    expect(profile).toContain('Avatar(name: profile.name, photoUrl: profile.photoUrl, size: 84, light: true)')
  })
})
