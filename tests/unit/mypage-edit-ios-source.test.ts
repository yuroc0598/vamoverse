import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const edit = readFileSync('ios-native/Vamoverse/EditProfileScreen.swift', 'utf8')
const coach = readFileSync('ios-native/Vamoverse/CoachProfileEdit.swift', 'utf8')
const appLink = readFileSync('ios-native/VamoKit/Sources/VamoKit/AppLink.swift', 'utf8')
const navigator = readFileSync('ios-native/Vamoverse/Navigator.swift', 'utf8')

describe('Native Edit profile source contract', () => {
  it('routes one editor from Me and keeps the old edit link landing on it', () => {
    expect(appLink).toContain('    case editProfile\n')
    expect(appLink).toContain('case .editProfile: "/me/edit-profile"')
    expect(navigator).toContain('case .editProfile: EditProfileScreen(account: account)')
    expect(navigator).toContain('case .myPageEdit: EditProfileScreen(account: account)')
    expect(navigator.match(/EditProfileScreen\(account: account\)/g)).toHaveLength(2)
  })

  it('orders photo, name, username, switches, mobile and email, with coaching rows only for providers', () => {
    expect(edit).toContain('PhotoButton(playerId: nil, name: details.displayName, photoUrl: details.photoUrl, size: 96, badge: true, badgeLight: true, saved: reload)')
    expect(edit).toContain('EditProfileLeafRow(title: "Name"')
    expect(edit).toContain('EditProfileLeafRow(title: "Username"')
    expect(edit).toContain('EditProfileLeafRow(title: "Mobile"')
    expect(edit).toContain('EditProfileLeafRow(title: "Email"')
    expect(edit).toContain('"Everyone can see your profile. Turn off what you don’t want to show."')
    expect(edit).toContain('"Only you see your mobile number and email."')
    expect(edit).toContain('if isProvider {')
    expect(edit).toContain('EditProfileSwitchRow(title: pricesTitle')
    expect(edit).toContain('EditProfileSwitchRow(title: "Home courts"')
    expect(edit).toContain('EditProfileSwitchRow(title: "Credentials"')
    expect(edit).toContain('EditProfileSwitchRow(title: "Open classes"')
    expect(edit).toContain('if data.settings?.offersCoaching == true {')
  })

  it('gives every switch row a button plus a switch, with Add and no switch when empty', () => {
    expect(edit).toContain('Text(value ?? "Add")')
    expect(edit).toContain('if value != nil {')
    expect(edit).toContain('SwitchButton(on: visible, action: { flip(key) }')
    expect(edit).toContain('EditProfileSwitchOnlyRow(title: "Following and followers"')
    expect(edit).toContain('let patch = ProfileVisibilityPatch([key: next])')
    expect(edit).toContain('visibility = try await session.api.run(.updateProfileVisibility, patch)')
    expect(edit).toContain('title: "About me", value: AboutMe.shown(details.aboutMe)')
  })

  it('names coach prices by role and summarizes values from the loaded rows', () => {
    expect(edit).toContain('data.settings?.offersCoaching == true ? "Lessons and prices" : "Hitting and prices"')
    expect(edit).toContain('"1 court"')
    expect(edit).toContain('"1 class"')
    expect(edit).toContain('"All \\(total)"')
    expect(edit).toContain('"\\(on) of \\(total)"')
    expect(edit).toContain('"1 child"')
  })

  it('saves text leaves by themselves with no Save button and keeps the refused value out', () => {
    expect(edit).toContain('"Changes save automatically."')
    expect(edit).toContain('"Removing it also turns off email updates. Changes save automatically."')
    expect(edit).not.toContain('Button("Save")')
    expect(edit).toContain('draft = saved')
    expect(edit).toContain('line = .failed(error.plainMessage)')
    expect(edit).toContain('.onDisappear { commit() }')
  })

  it('reuses the account photo, rating, about and mobile screens as leaves', () => {
    expect(edit).toContain('AboutMeScreen(initial: details.aboutMe, reload: reload, close:')
    expect(edit).toContain('RatingScreen(player: me, reload: reload, close:')
    expect(edit).toContain('ChangeMobileEntryScreen(model: mobile, complete:')
    expect(edit).toContain('ChangeMobileModel(api: session.api, currentPhone: phone')
  })

  it('edits prices through the price sheet with Save and Remove, packs through the pack editor, courts through the shared page', () => {
    expect(coach).toContain('.sheet(item: $priced) { rate in')
    expect(coach).toContain('CoachPriceSheet(rate: rate,')
    expect(coach).toContain('NavigationLink(value: AppLink.packEditor(id: pack.id')
    expect(coach).toContain('NavigationLink(value: AppLink.packEditor(id: nil')
    expect(coach).toContain('NavigationLink(value: hittingOnly ? AppLink.hitting() : AppLink.lessons())')
    expect(edit).toContain('navigator.open(.coachingCourts, isProvider: isProvider)')
    expect(coach).toContain('session.api.run(.updateCoachSettings, input)')
    expect(coach).toContain('await store(rate: nil, done: "Removed.")')
  })

  it('refuses a price above the session maximum in place with the digits kept', () => {
    expect(coach).toContain('"That price looks too high. The most is $1,000 per session."')
    expect(coach).toContain('"Enter a price above $0."')
    expect(coach).toContain('guard cents <= 100000 else {')
    expect(coach).toContain('.accessibilityIdentifier("prices.sheet.error")')
    expect(coach).toContain('.onChange(of: price) { _, _ in error = nil }')
  })

  it('keeps every credential field in the sheet and the profile line with expiry', () => {
    expect(coach).toContain('Picker("Credential", selection: $pick)')
    expect(coach).toContain('FormField("Level (optional)"')
    expect(coach).toContain('FormField("Year (optional)"')
    expect(coach).toContain('private var ready: Bool { !name.isEmpty }')
    expect(coach).toContain('FormField("Link to proof (optional)"')
    expect(coach).toContain('Toggle("Expires", isOn: $hasExpiry)')
    expect(coach).toContain('if pick == "Other"')
    expect(coach).toContain('session.api.run(existing == nil ? .addCertification : .changeCertification, input)')
    expect(coach).toContain('session.api.run(.removeCertification, CertificationIdInput(certificationId: existing.id))')
    expect(coach).toContain('.accessibilityIdentifier("credentials.sheet.error")')
    expect(coach).toContain('"Couldn\u2019t save the credential. Try again."')
    expect(coach).toContain('Text(c.label)')
    expect(coach).toContain('"Expired"')
    expect(coach).not.toContain('"Certification"')
  })

  it('words hitter packs in sessions and links all hitting and packs', () => {
    expect(coach).toContain('hittingOnly ? "sessions" : "lessons"')
    expect(coach).toContain('hittingOnly ? "All hitting and packs" : "All lessons and packs"')
  })

  it('adds a junior private price from the row, the sheet and the settings rate', () => {
    expect(coach).toContain('"Junior private \\(juniorLength) min"')
    expect(coach).toContain('.accessibilityIdentifier("prices.row.junior")')
    expect(coach).toContain('CoachJuniorPriceSheet(settings: data.settings, lengthMinutes: juniorLength, reload: reload)')
    expect(coach).toContain('input.rateJuniorPrivateCents = rate')
    expect(coach).toContain('session.api.run(.updateCoachSettings, input)')
    expect(coach).toContain('"Saved. New bookings use this price."')
    expect(coach).toContain('if !missing.isEmpty || juniorMissing {')
  })

  it('paints open classes like Edit: grey page, white lineless card', () => {
    expect(coach).toContain('.background(Color(hex: 0xF5F6F6).ignoresSafeArea())')
    expect(coach).toContain('.background(RoundedRectangle(cornerRadius: 16, style: .continuous).fill(Color.white))')
  })
})
