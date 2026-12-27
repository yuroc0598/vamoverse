import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

const list = readFileSync('ios-native/Vamoverse/FollowScreen.swift', 'utf8')
const me = readFileSync('ios-native/Vamoverse/MeProfile.swift', 'utf8')
const provider = readFileSync('ios-native/Vamoverse/ProviderScreen.swift', 'utf8')
const appLink = readFileSync('ios-native/VamoKit/Sources/VamoKit/AppLink.swift', 'utf8')
const navigator = readFileSync('ios-native/Vamoverse/Navigator.swift', 'utf8')

describe('follow lists, Me entries and the coach page (87, 177)', () => {
  it('routes each Me number to its list tab', () => {
    expect(appLink).toContain('case followList(tab: String)')
    expect(appLink).toContain('"/me/follow/\\(tab)"')
    expect(navigator).toContain('case .followList(let tab): FollowScreen(startTab: tab)')
    expect(me).toContain('AppLink.followList(tab: "following")')
    expect(me).toContain('AppLink.followList(tab: "followers")')
    expect(me).toContain('AppLink.followList(tab: "connected")')
    expect(me).toContain('.accessibilityIdentifier("me.followers")')
  })

  it('lists three tabs with counts, search from eleven, and per-tab empty states', () => {
    expect(list).toContain('Text("\\(title(key)) \\(rows(key).count)")')
    expect(list).toContain('rows(tab).count >= 11')
    expect(list).toContain('.accessibilityIdentifier("follow.search")')
    expect(list).toContain('"Not following anyone yet."')
    expect(list).toContain('"No followers yet."')
    expect(list).toContain('"No connections yet."')
    expect(list).toContain('"No matches."')
    expect(list).toContain('"You follow each other."')
  })

  it('sorts followers follow-back-first by name once, and marks them seen on open', () => {
    expect(list).toContain('let left = $0.followedBy && !$0.following')
    expect(list).toContain('.markFollowersSeen, NoInput())')
    expect(list).toContain('FollowText.isNew(person)')
  })

  it('rows open the person and carry a compact follow button', () => {
    expect(list).toContain('navigator.open(.player(userId: person.userId)')
    expect(list).toContain('PairFollowButton(follow: $follow, userId: person.userId, name: person.name, green: true, compact: true')
    expect(list).toContain('.accessibilityIdentifier("follow.row.\\(person.userId)")')
  })

  it('the coach page follows the approved look with counts, cards and follow', () => {
    expect(provider).toContain('FollowCountsLine(counts: counts)')
    expect(provider).toContain('PersonChips(chips: chips)')
    expect(provider).toContain('VamoFormat.levelShortFirst(ratings: provider.ratings, tier: provider.tier)')
    expect(provider).toContain('PairFollowButton(follow: $follow, userId: userId, name: provider.displayName')
    expect(provider).toContain('identifier: "provider.follow"')
    expect(provider).toContain('identifier: "provider.followState"')
    expect(provider).toContain('.accessibilityIdentifier("provider.share")')
    expect(provider).toContain('.accessibilityIdentifier("provider.prepaidLeft")')
    expect(provider).toContain('.accessibilityIdentifier("provider.openClass.\\(row.offeringId)")')
    expect(provider).toContain('.accessibilityIdentifier("provider.fullCalendar")')
  })

  it('resolves the coach user id from the coach page and loads follow state for it', () => {
    expect(provider).toContain('session.api.run(.getCoach, SlugInput(slug: slug))')
    expect(provider).toContain('head?.userId ?? schedule.provider.userId')
    expect(provider).toContain('coachUserId: coachUserId')
    expect(provider).toContain('data.coachUserId')
  })

  it('always says Book: the booking page behind explains when there are no open times', () => {
    expect(provider).toContain('Text(ProviderBookEntry.label)')
    expect(provider).toContain('.accessibilityIdentifier("provider.book")')
    expect(provider).not.toContain('provider.requestLesson')
    expect(provider).not.toContain('LessonAskSection(')
  })

  it('rows a junior private price under the private lesson when the rate is set', () => {
    expect(provider).toContain('ForEach(Array(data.prices.enumerated())')
    expect(provider).toContain('OfferRates.title(label: price.label')
    expect(provider).toContain('OfferRates.price(price)')
  })

  it('states the reader\u2019s booking and the spots left on every open class', () => {
    expect(provider).toContain('classStatus(row.session)')
    expect(provider).toContain('"You\u2019re booked"')
    expect(provider).toContain('"On the waitlist"')
    expect(provider).toContain('"1 spot left"')
    expect(provider).toContain('session.mineChild?.child?.firstName')
  })

  it('shows a white photo circle like Me', () => {
    expect(provider).toContain('Avatar(name: provider.displayName, photoUrl: provider.avatarUrl, size: 84, light: true)')
  })
})
