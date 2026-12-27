import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { ME_COPY } from '@/lib/format'

const me = readFileSync('ios-native/Vamoverse/MeScreen.swift', 'utf8')
const profile = readFileSync('ios-native/Vamoverse/MeProfile.swift', 'utf8')
const kit = readFileSync('ios-native/VamoKit/Sources/VamoKit/MyPage.swift', 'utf8')
const navigator = readFileSync('ios-native/Vamoverse/Navigator.swift', 'utf8')
const appLink = readFileSync('ios-native/VamoKit/Sources/VamoKit/AppLink.swift', 'utf8')

describe('Native Me profile source contract', () => {
  it('renders Me as the profile itself with no bar above the header and no public-page links', () => {
    expect(me).not.toContain('EPTabRootScreen(title: "Me"')
    expect(profile).toContain('.toolbar(.hidden, for: .navigationBar)')
    expect(profile).not.toContain('MyPageScreen(')
    expect(profile).not.toContain('MyPublicPageScreen(')
    expect(profile).not.toContain('providerPublicLink')
    expect(profile).not.toContain('Open My page')
    expect(profile).not.toContain('Open your public page')
    expect(me).not.toContain('MyPublicPageScreen')
    expect(navigator).toContain('case .myPage: MeScreen(account: account, back: { navigator.pop() })')
    expect(navigator).toContain('case .myPublicPage: MeScreen(account: account, back: { navigator.pop() })')
  })

  it('shows photo, name and handle as plain identity, then counts, intro, labels, two buttons and two tiles', () => {
    expect(profile).toContain('Avatar(name: liveName, photoUrl: details.photoUrl, size: MeProfileLook.photo, light: true)')
    expect(profile).toContain('.accessibilityIdentifier("me.name")')
    expect(profile).toContain('.accessibilityIdentifier("me.username")')
    expect(profile).toContain('MeProfileFollowNumber(value: follow.following, word: "Following")')
    expect(profile).toContain('MeProfileFollowNumber(value: follow.followers, word: "Followers")')
    expect(profile).toContain('MeProfileFollowNumber(value: follow.connected, word: "Connected")')
    expect(profile).toContain('if follow.newFollowers > 0')
    expect(profile).toContain('"Add a short intro"')
    expect(profile).toContain('NavigationLink(value: AppLink.editProfile)')
    expect(profile).toContain('NavigationLink(value: AppLink.shareProfile)')
    expect(profile).toContain('.accessibilityIdentifier("me.editProfile")')
    expect(profile).toContain('.accessibilityIdentifier("me.share")')
    expect(profile).toContain('coachesTile')
    expect(profile).toContain('secondTile')
    expect(profile).toContain('MeProfileWhistle()')
    expect(profile).toContain('proxy.size.width + 2 * MeProfileLook.side >= 371')
    expect(profile).toContain('Circle().fill(MeProfileLook.coral)')
    expect(profile).toContain('.overlay(alignment: .topTrailing)')
    expect(profile).toContain('.fixedSize(horizontal: true, vertical: false)')
    expect(profile).toContain('" to pay"')
    expect(profile).toContain('.frame(minHeight: proxy.size.height, alignment: .top)')
  })

  it('hides switched-off lines on the top of Me while the follow counts stay', () => {
    expect(profile).toContain('if shown(.aboutMe), let about = AboutMe.shown(details.aboutMe)')
    expect(profile).toContain('if shown(.rating), let rating = ratingLabel')
    expect(profile).toContain('if shown(.city), let city = details.city')
    expect(profile).toContain('if shown(.family), kids > 0')
    expect(profile).toContain('if let follow = data.page.follow {')
    expect(profile).toContain('func shown(_ key: ProfileVisibilityKey) -> Bool')
  })

  it('labels the role without ever calling a parent Parent', () => {
    expect(profile).not.toContain('"Parent"')
    expect(profile).toContain('extras?.settings?.offersCoaching == true { return "Coach" }')
    expect(profile).toContain('return "Paid hitter"')
    expect(profile).toContain('return extras?.ownPlayer == nil ? nil : "Player"')
  })

  it('orders the first card Past Sessions, Money, Progress when Family is on, then Start coaching, with Settings alone', () => {
    expect(profile).toContain('NavigationLink(value: AppLink.sessions)')
    expect(profile).toContain('.accessibilityIdentifier("me.pastSessions")')
    expect(profile).toContain('NavigationLink(value: moneyLink)')
    expect(profile).toContain('.accessibilityIdentifier("me.money")')
    expect(profile).toContain('if extras?.familyOn == true')
    expect(profile).toContain('.accessibilityIdentifier("me.progress")')
    expect(profile).toContain('if extras?.startCoaching == true')
    expect(profile).toContain('NavigationLink(value: AppLink.business(welcome: true))')
    expect(profile).toContain('.accessibilityIdentifier("me.startCoaching")')
    expect(profile).toContain('NavigationLink(value: AppLink.settingsHub)')
    expect(profile).toContain('.accessibilityIdentifier("me.settings")')
    const sheet = profile.slice(profile.indexOf('private var sheet: some View'))
    expect(sheet.indexOf('me.pastSessions')).toBeLessThan(sheet.indexOf('me.money'))
    expect(sheet.indexOf('me.money')).toBeLessThan(sheet.indexOf('me.progress'))
    expect(sheet.indexOf('me.progress')).toBeLessThan(sheet.indexOf('me.startCoaching'))
  })

  it('leaves the Money value out when there is nothing to pay', () => {
    expect(profile).toContain('detail != "Nothing to pay"')
    expect(profile).toContain('private var moneyValue: String?')
  })

  it('shows Start coaching only for confirmed non-provider adults through the existing gate', () => {
    expect(profile).toContain('StartCoachingGate.key(userId: session.account?.userId')
    expect(profile).toContain('adultConfirmed: session.account?.adultConfirmed ?? false, isProvider: session.account?.isProvider ?? false')
    expect(profile).toContain('StartCoachingGate.verdict(started: key, current: key, page: data.page)')
    expect(profile).toContain('startCoaching: verdict?.startCoaching == true')
  })

  it('keeps one Me snapshot store shared by the tab and pushed screens', () => {
    expect(me).not.toContain('MeSnapshotStore()')
    expect(me).toContain('private var store: MeSnapshotStore { navigator.meStore }')
    expect(navigator.match(/MeSnapshotStore\(\)/g)).toHaveLength(1)
    expect(navigator).toContain('@ObservationIgnored let meStore = MeSnapshotStore()')
    expect(navigator).toContain('case .account: ProfileScreen(account: account)')
    expect(appLink).toContain('    case myPage\n')
    expect(appLink).toContain('case .myPage: "/me/my-page"')
    expect(appLink).toContain('    case editProfile\n')
    expect(appLink).toContain('case .editProfile: "/me/edit-profile"')
  })

  it('keeps the child signal for the role label, not setup eligibility, and uses the server’s rating prompt copy', () => {
    expect(kit).toContain('page.groups.first { $0.key == "settings" }?.rows.contains { $0.key == "addChild" } == true')
    expect(kit).toContain('!isProvider && adultConfirmed && page != nil')
    expect(kit).toContain('return MyPageVerdict(key: started, role: MyPage.role(page), startCoaching: true)')
    expect(kit).not.toContain('role(page) == .player')
    expect(kit).not.toContain('startCoaching: role == .player')
    expect(kit).toContain('guard let started, started == current, let page else { return nil }')
    expect(kit).toContain('guard let userId, confirmedGeneration == generation, onboarded, (next ?? "done") == "done", !choosingPassword,')
    expect(kit).toContain(`public static let addRatingPrompt = "${ME_COPY.addRating}"`)
  })
})
