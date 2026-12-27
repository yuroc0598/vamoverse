import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

const screen = readFileSync('ios-native/Vamoverse/CoachesScreen.swift', 'utf8')
const me = readFileSync('ios-native/Vamoverse/MeProfile.swift', 'utf8')
const navigator = readFileSync('ios-native/Vamoverse/Navigator.swift', 'utf8')
const appLink = readFileSync('ios-native/VamoKit/Sources/VamoKit/AppLink.swift', 'utf8')

describe('Coaches page (287)', () => {
  it('routes one Coaches page from the Me tile', () => {
    expect(appLink).toContain('    case coaches\n')
    expect(appLink).toContain('case .coaches: "/me/coaches"')
    expect(navigator).toContain('case .coaches: CoachesScreen()')
    expect(me).toContain('NavigationLink(value: AppLink.coaches) {')
    expect(me).toContain('.accessibilityIdentifier("me.tile.coaches")')
  })

  it('lists coaches in one card with photo, name, role, Next, Book and Message', () => {
    expect(screen).toContain('session.api.allPages(.listMyCoaches, NoInput())')
    expect(screen).toContain('Avatar(name: coach.name, photoUrl: coach.photoUrl, size: 44)')
    expect(screen).toContain('CoachesText.role(coach.roleLabel)')
    expect(screen).toContain('CoachesText.nextLine(lesson: next, prepaidLeft: coach.prepaidLeft)')
    expect(screen).toContain('"Next: \\(day)"')
    expect(screen).toContain('.accessibilityIdentifier("coaches.next.\\(coach.providerId)")')
    expect(screen).toContain('navigator.open(.provider(slug: coach.slug)')
    expect(screen).toContain('NavigationLink(value: AppLink.bookCoach(slug: coach.slug))')
    expect(appLink).toContain('case .bookCoach(let slug): "/p/\\(slug)#book"')
    expect(navigator).toContain('case .bookCoach(let slug): AvailabilityBookScreen(slug: slug)')
    expect(screen).toContain('.accessibilityIdentifier("coaches.row.\\(coach.providerId)")')
    expect(screen).toContain('.accessibilityIdentifier("coaches.book.\\(coach.providerId)")')
    expect(screen).toContain('.accessibilityIdentifier("coaches.message.\\(coach.providerId)")')
    expect(screen).toContain('session.api.run(.startThread, StartThreadInput(providerId: coach.providerId))')
    expect(screen).toContain('.conversation(id: String(id))')
  })

  it('offers Find a coach when empty', () => {
    expect(screen).toContain('"Coaches show here after your first booking."')
    expect(screen).toContain('navigator.open(.find, isProvider:')
    expect(screen).toContain('.accessibilityIdentifier("coaches.find")')
  })

  it('counts the Me tile from the same answer with the earliest next lesson', () => {
    expect(me).toContain('CoachesText.tileFact(coaches: coaches)')
    expect(screen).toContain('"Find a coach"')
    expect(screen).toContain('"Next " + tileDay.string(from: next)')
  })
})
