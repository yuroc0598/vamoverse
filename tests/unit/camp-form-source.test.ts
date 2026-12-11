import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

const form = readFileSync('ios-native/Vamoverse/EventForm.swift', 'utf8')
const components = readFileSync('ios-native/Vamoverse/Components.swift', 'utf8')
const shortForm = form.slice(form.indexOf('private var campShortForm'), form.indexOf('private var campMoreOptions'))
const moreOptions = form.slice(form.indexOf('private var campMoreOptions'), form.indexOf('private func audienceLabel'))

describe('06 camp short form (option B)', () => {
  it('shows the mock short fields in the default view in the mock order', () => {
    const order = [
      'FormField("Name"',
      'scope: "eventForm.place"',
      'FormBoxedDate(label: "First day"',
      'FormBoxedDate(label: "Last day"',
      'FormBoxedDate(label: "Starts daily"',
      'FormBoxedDate(label: "Ends daily"',
      'FormField("Min age"',
      'FormField("Max age"',
      'FormBoxedPicker(label: d.kind == "match"',
      'Stepper("Spots (per day)',
      'Toggle("Free"',
      'FormField("Price"',
    ]
    let at = -1
    for (const token of order) {
      const next = shortForm.indexOf(token)
      expect(next, token).toBeGreaterThan(at)
      at = next
    }
    expect(shortForm).toContain('prompt: "$350"')
    expect(shortForm).toContain('identifier: "eventForm.title"')
    expect(shortForm).toContain('SageHeader("CAMP")')
    expect(shortForm).toContain('Text("SCHEDULE")')
    expect(shortForm).toContain('SageHeader("PLAYERS")')
    expect(shortForm).toContain('Text("PRICE")')
    expect(shortForm).not.toContain('EPSegmented(selection: $d.kind')
    expect(shortForm).not.toContain('Levels for players without a rating')
    expect(shortForm).toContain(': "Level", selection: $d.levelSystem, options: [')
    expect(shortForm).toContain('scope: "eventForm.place", labelCaps: false)')
  })

  it('uses sentence-case Court labels and Menu pickers with a single chevron-down across the event forms (frames 06/07)', () => {
    expect(form.match(/selection: \$d\.audience, options:/g)).toHaveLength(2)
    expect(components).toContain('Menu {')
    expect(components).not.toContain('pickerStyle(.menu)')
    expect(components).toContain('Image(systemName: "chevron.down")')
    expect(form).toContain('scope: "eventForm.court", labelCaps: false)')
    expect(form).toContain('scope: "eventForm.moreCourt", labelCaps: false)')
  })

  it('lays the form out in a scroll view with 17pt margins on white, halves at an 11pt gap', () => {
    const body = form.slice(form.indexOf('var body: some View'), form.indexOf('private var campShortForm'))
    expect(body).toContain('ScrollView {')
    expect(body).toContain('VStack(alignment: .leading, spacing: 16) {')
    expect(body).toContain('.padding(.horizontal, 17)')
    expect(body).toContain('.background(EP.white)')
    expect(form).not.toContain('Section')
    expect(form).not.toContain('listRowBackground')
    expect(shortForm).toContain('HStack(spacing: 11) {')
    expect(shortForm).toContain('FormField("Min age", text: $d.ageMin')
    expect(shortForm).toContain('FormField("Max age", text: $d.ageMax')
    expect(shortForm).toContain(': "Level", selection: $d.levelSystem')
    expect(shortForm).toContain('FormBoxedPicker<String>.Option(value: "", label: d.kind == "match" ? "None" : "Any level")')
    expect(form.match(/compact: true/g)).toHaveLength(16)
  })

  it('sizes the tournament description to 65pt via the shared multiline height', () => {
    expect(form).toContain('FormField("Description (optional)", text: $d.description, multiline: true, boxed: true, multilineHeight: 65, lines: 2...8)')
  })

  it('gives the tournament level picker the same Menu options as the camp one (frame 07)', () => {
    expect(form.match(/selection: \$d\.levelSystem, options: \[/g)).toHaveLength(2)
  })

  it('keeps exactly one More options row, collapsed by default, behind the short form', () => {
    expect(form.match(/"More options"/g)).toHaveLength(1)
    expect(form).toContain('DisclosureGroup("More options", isExpanded: $showMoreOptions)')
    expect(form).toContain('@State private var showMoreOptions = false')
    expect(form).toContain('.accessibilityIdentifier("eventForm.moreOptions")')
    const body = form.slice(form.indexOf('var body: some View'), form.indexOf('private var campShortForm'))
    expect(body.indexOf('campShortForm')).toBeLessThan(body.indexOf('campMoreOptions'))
    expect(body.indexOf('campMoreOptions')).toBeLessThan(body.indexOf('eventForm.save'))
  })

  it('moves everything else behind More options with defaults and identifiers untouched', () => {
    for (const token of [
      'FormField("Description (optional)"',
      'FormBoxedPicker(label: "For"',
      'scope: "eventForm.moreCourt"',
      'FormField("Location notes (optional)"',
      'Toggle("Sign-up deadline (optional)"',
      'Stepper("Full refund until (days before the first day)',
      'Stepper("Money back after that (%):',
      'Toggle("Show in Find"',
      'Toggle("Early-bird price (optional)"',
      'FormField("Early-bird price (optional)"',
      'FormBoxedDate(label: "Early bird until"',
      'FormField("Spots in this group (optional)"',
      'Toggle("Every day of the camp"',
      'MultilineField(label: "Waiver"',
    ]) {
      expect(moreOptions, token).toContain(token)
      expect(shortForm, token).not.toContain(token)
    }
    expect(shortForm).not.toContain('FormBoxedPicker(label: "For"')
    expect(shortForm).not.toContain('FormBoxedPicker(label: "Court"')
  })

  it('leaves the contract alone: payload, validation, defaults and identifiers', () => {
    for (const token of [
      'identifier: "eventForm.title"',
      '.accessibilityIdentifier("eventForm.publish")',
      '.accessibilityIdentifier("eventForm.save")',
      '.accessibilityIdentifier("eventForm.saveTop")',
      '.accessibilityIdentifier("form.back")',
      'FieldErrorText(error: fieldError, field: "options.\\(index).priceCents")',
      'FieldErrorText(error: fieldError, field: "options.\\(index).earlyPriceCents")',
      'let input = EventInput(',
      'EventInput.Schedule(',
      'EventInput.Option(',
      'EventInput.Level(',
      'refund: .init(fullRefundDaysBefore:',
      'waiverBody:',
      '"Add a price, or make it free."',
      '"Enter a number of spots, or leave it empty for no limit"',
      'var audience = "juniors"',
      'var capacity = 20',
      'var free = false',
      'weekdays: Set<Int> = [1, 2, 3, 4, 5]',
      'var fullRefundDaysBefore = 7',
      'var lateRefundPct = 50',
      'var listed = true',
      'var label = "Whole camp"',
    ]) expect(form, token).toContain(token)
  })

  it('leaves the tournament form exactly as it was', () => {
    const matchBranch = form.slice(form.indexOf('} else {'), form.indexOf('private var campShortForm'))
    for (const token of [
      'FormField("Description (optional)", text: $d.description',
      'FormBoxedPicker(label: "Format"',
      'FormBoxedPicker(label: "Who"',
      'Stepper("Players:',
      'FormBoxedPicker(label: "Rating (seeding uses it)"',
      'scope: "eventForm.court"',
    ]) expect(matchBranch, token).toContain(token)
  })
})
