import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

const picker = readFileSync('ios-native/Vamoverse/CourtPicker.swift', 'utf8')
const controls = readFileSync('ios-native/Vamoverse/EPControls.swift', 'utf8')
const models = readFileSync('ios-native/VamoKit/Sources/VamoKit/ProviderModels.swift', 'utf8')
const commands = readFileSync('ios-native/VamoKit/Sources/VamoKit/ProviderCommands.swift', 'utf8')

describe('court picker everywhere (#court-picker)', () => {
  it('is one reusable view bound to a home-court id plus a free-text place', () => {
    for (const token of [
      'struct CourtPicker: View',
      '@Binding var courtId: String',
      '@Binding var place: String',
      'struct CourtOption: Equatable, Identifiable, Hashable',
      'init(_ court: Court)',
      'init(_ choice: EventNewDefaults.CourtChoice)',
      'courts.filter(\\.active)',
    ]) expect(picker, token).toContain(token)
  })

  it('renders home-court chips in one row with the pick first and Find-a-court below (frames 06/07/160)', () => {
    for (const token of [
      'orderedChips',
      'ScrollView(.horizontal, showsIndicators: false)',
      'HStack(spacing: 8)',
      '"Find a court…"',
      '.font(.system(size: 13, weight: .medium))',
      '.padding(.horizontal, 12)',
      '.padding(.vertical, 7)',
      'RoundedRectangle(cornerRadius: 16)',
      'lineWidth: dashed && !selected ? 1.5 : 1',
      'pickedId == result.id ? EP.courtSelected : Color.clear',
    ]) expect(picker, token).toContain(token)
    expect(picker).not.toContain('CourtChipFlow(spacing: 8)')
    expect(picker).not.toContain('Color(hex: 0x')
  })

  it('renders the Court label caps by default with a sentence-case option (frames 06/07/160/167)', () => {
    expect(picker).toContain('var labelCaps = true')
    expect(picker).toContain(".font(.subheadline)")
    expect(picker).toContain('EP.text(.primary, on: .white)')
    const sheet = readFileSync('ios-native/Vamoverse/CalendarAvailabilitySheet.swift', 'utf8')
    expect(sheet).toContain('scope: "calendar.form.court", labelCaps: false)')
  })

  it('finds courts with Apple MapKit, distances, a map preview and add-to-home', () => {
    for (const token of [
      'MKLocalSearch(request: request)',
      'request.resultTypes = .pointOfInterest',
      'distance(from: $0) / 1609.344',
      '"%.1f mi"',
      'Map(position: $camera',
      'Marker(picked.name, coordinate: picked.coordinate)',
      '.frame(height: 132)',
      'RoundedRectangle(cornerRadius: 12)',
      'Image(systemName: addHome ? "checkmark.square.fill" : "square")',
      '@State private var addHome = true',
      '"Add to my home courts"',
      '"Use this court"',
      '"Find a court"',
      '"Tap a court to preview it."',
      '"No courts nearby."',
      'item.identifier?.rawValue',
      'latitude: picked.latitude, longitude: picked.longitude, placeId: picked.placeId',
      'session.api.run(.addCourt, input)',
      '"Added to your home courts."',
      'NSLocationWhenInUseUsageDescription',
    ]) expect(picker, token).toContain(token)
  })

  it('sizes Use this court to the 46pt mock with 17pt insets and re-requests location after grant (frame 166)', () => {
    for (const token of [
      'buttonHeight: 46',
      '.listRowInsets(EdgeInsets(top: 0, leading: 17, bottom: 0, trailing: 17))',
      'locationManagerDidChangeAuthorization',
      'manager.requestLocation()',
      'var buttonHeight: CGFloat? = nil',
    ]) expect(picker + controls, token).toContain(token)
  })

  it('carries lat/lng/place-id through the Swift Court model null-safely', () => {
    for (const token of [
      'public let latitude: Double?',
      'public let longitude: Double?',
      'public let placeId: String?',
      'latitude: Double? = nil, longitude: Double? = nil, placeId: String? = nil',
    ]) expect(models + commands, token).toContain(token)
    expect(commands).toContain('Output == Court { public static var addCourt')
  })

  it('is the only court control on every form it covers', () => {
    const lesson = readFileSync('ios-native/Vamoverse/SingleLessonScreen.swift', 'utf8')
    expect(lesson).toContain('CourtPicker(courtId: $courtId, place: $locationName')
    expect(lesson).not.toContain('FormField("Where"')
    const event = readFileSync('ios-native/Vamoverse/EventForm.swift', 'utf8')
    expect(event.match(/CourtPicker\(courtId: \$d\.courtId, place: \$d\.locationName/g)).toHaveLength(3)
    expect(event).not.toContain('FormBoxedPicker(label: "Court"')
    const offering = readFileSync('ios-native/Vamoverse/OfferingScreens.swift', 'utf8')
    expect(offering).toContain('CourtPicker(courtId: $form.courtId, place: $form.locationName')
    expect(offering).not.toContain('Picker("Where"')
    const availability = readFileSync('ios-native/Vamoverse/CalendarAvailabilitySheet.swift', 'utf8')
    expect(availability).toContain('CourtPicker(courtId: courtSelection, place: $courtPlace,')
    expect(availability).toContain('scope: "calendar.form.court"')
    expect(availability).not.toContain('Picker("Court", selection:')
    expect(availability).toContain('FormDateTimeRow(label: "Start"')
    expect(availability).toContain('FormDateTimeRow(label: "End"')
    expect(availability).toContain('identifier: "calendar.form.start"')
    expect(availability).toContain('identifier: "calendar.form.end"')
    expect(availability).toContain('identifier: "calendar.form.start", labelWeight: .regular, compact: true, timeZone: TimeZone(identifier: layout.timezone) ?? .current)')
    expect(availability).toContain('identifier: "calendar.form.end", labelWeight: .regular, compact: true, timeZone: TimeZone(identifier: layout.timezone) ?? .current)')
  })

  it('renders the make-available sheet on white with the date rows carded, a sentence-case Court label and a filled Save (frame 167)', () => {
    const availability = readFileSync('ios-native/Vamoverse/CalendarAvailabilitySheet.swift', 'utf8')
    expect(availability.match(/Form \{/g)).toHaveLength(1)
    expect(availability).toContain('ScrollView {')
    expect(availability).toContain('.padding(.horizontal, 17)')
    expect(availability).toContain('.background(EP.white)')
    expect(availability).toContain('Rectangle().fill(EP.hairline).frame(height: EmeraldPearl.Geometry.hairline).accessibilityHidden(true)')
    expect(availability).toContain('.padding(.leading, 14)')
    expect(availability).toContain('.padding(.trailing, 26)')
    expect(availability).toContain('RoundedRectangle(cornerRadius: EmeraldPearl.Geometry.cardRadius, style: .continuous).strokeBorder(EP.hairline, lineWidth: EmeraldPearl.Geometry.hairline)')
    expect(availability).toContain('scope: "calendar.form.court", labelCaps: false')
    expect(availability).toContain('.buttonStyle(EPButtonStyle(role: .primary, minHeight: 46))')
    const picker = readFileSync('ios-native/Vamoverse/CourtPicker.swift', 'utf8')
    expect(picker).toContain('var labelCaps = true')
    expect(picker).toContain(".font(.subheadline)")
  })

  it('asks for location only to measure result distances', () => {
    const debug = readFileSync('ios-native/Config/Info-Debug.plist', 'utf8')
    const release = readFileSync('ios-native/Config/Info-Release.plist', 'utf8')
    for (const plist of [debug, release]) expect(plist).toContain('NSLocationWhenInUseUsageDescription')
  })

  it('renders distances in simulator captures via the -VamoMockLocation launch-arg seam (166, 6.5)', () => {
    for (const token of [
      'applyMockLocationIfPresent()',
      '"-VamoMockLocation"',
      'ProcessInfo.processInfo.arguments',
      'guard userLocation == nil else { return }',
      'userLocation = CLLocation(latitude: parts[0], longitude: parts[1])',
    ]) expect(picker, token).toContain(token)
  })

  it('sets result-row insets for screen x30/31 ink (166, 6.5b3; sheet full-bleed at rows, ~1.5 glyph bearing)', () => {
    expect(picker).toContain('.padding(.leading, 29)')
    expect(picker).toContain('.padding(.trailing, 29)')
  })

  it('shows row distances like "1.2 mi" once a device location exists (166 accepted: simulator has none)', () => {
    for (const token of [
      'var distanceText: String?',
      '"%.1f mi"',
      'requestWhenInUseAuthorization()',
      'origin.map { location.distance(from: $0) / 1609.344 }',
      'if let distance = result.distanceText',
    ]) expect(picker, token).toContain(token)
  })
})
