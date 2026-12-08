import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

const settings = readFileSync('ios-native/Vamoverse/SettingsScreens.swift', 'utf8')
const part = (text: string, from: string, to: string) => {
  const start = text.indexOf(from)
  expect(start, from).toBeGreaterThan(-1)
  const end = text.indexOf(to, start + from.length)
  expect(end, to).toBeGreaterThan(start)
  return text.slice(start, end)
}
const profile = part(settings, 'private struct ProfileForm', 'struct NotificationsSettingsScreen')
const index = part(profile, '    var body: some View {', '    private func shown(')
const row = part(profile, '    private func fieldRow(', '    private func fieldLeaf(')
const mobileRow = part(profile, '    @ViewBuilder private var mobileRow', '    private func openMobile(')
const openMobile = part(profile, '    private func openMobile(', '    private func fieldRow(')
const leaf = part(profile, '    private func fieldLeaf(', '    @ViewBuilder private func fieldEditor(')
const editor = part(profile, '    @ViewBuilder private func fieldEditor(', '    private func canonical(')

describe('Native Profile index and one-field leaves (r6)', () => {
  it('lists Name, Username, City, Rating, Mobile and Email as an index and opens a separate one-field editor for each of Name, Username, City and Email', () => {
    for (const field of ['name', 'username', 'city', 'email']) expect(index).toContain(`fieldRow(.${field})`)
    expect(index.match(/fieldRow\(\./g)).toHaveLength(4)
    expect(index.indexOf('fieldRow(.name)')).toBeLessThan(index.indexOf('fieldRow(.username)'))
    expect(index.indexOf('fieldRow(.username)')).toBeLessThan(index.indexOf('fieldRow(.city)'))
    expect(index.indexOf('fieldRow(.city)')).toBeLessThan(index.indexOf('profile.rating'))
    expect(index.indexOf('profile.rating')).toBeLessThan(index.indexOf('                mobileRow\n'))
    expect(index.indexOf('                mobileRow\n')).toBeLessThan(index.indexOf('fieldRow(.email)'))
    expect(index.match(/\bmobileRow\b/g)).toHaveLength(1)
    expect(index).not.toMatch(/FormField\(|KeypadField\(/)
    for (const [field, title] of [['name', 'Name'], ['username', 'Username'], ['city', 'City'], ['email', 'Email']]) expect(profile).toContain(`case .${field}: "${title}"`)
    expect(leaf).toContain('EPScreen(title: field.title)')
    expect(editor.match(/FormField\(|KeypadField\(/g)).toHaveLength(4)
  })

  it('pushes each leaf from a Profile-owned navigationDestination(item:) on the Form, never a NavigationLink(value:) with a private enum and never a new AppLink', () => {
    expect(profile).toContain('@State private var open: Field?')
    expect(row).toContain('Button { open = field } label: {')
    expect(index).toContain('.navigationDestination(item: $open) { fieldLeaf($0) }')
    expect(profile.match(/navigationDestination\(/g)).toHaveLength(2)
    expect(index).toContain('.navigationDestination(isPresented: Binding(get: { mobileShown }, set: { shown in if !shown { closeMobile() } })) {\n            if let mobile { ChangeMobileEntryScreen(model: mobile, complete: { finishMobile() }, leaveToProfile: { finishMobile() }) }\n        }')
    expect(index.indexOf('.navigationDestination(item: $open)')).toBeLessThan(index.indexOf('.navigationDestination(isPresented: Binding(get: { mobileShown }'))
    expect(profile).not.toMatch(/AppLink\.(mobile|changeMobile|phone)/)
    expect(profile.match(/NavigationLink\(value:/g)).toHaveLength(2)
    expect(profile).toContain('NavigationLink(value: AppLink.rating) {')
    expect(profile).toContain('NavigationLink(value: AppLink.parse("/settings/family#add"))')
    expect(profile).not.toMatch(/NavigationLink\(value: (open|\.field|Field)/)
    expect(profile).not.toMatch(/navigationBarBackButtonHidden|\.toolbar\s*\{/)
    expect(settings).not.toContain('navigationBarBackButtonHidden')
  })

  it('keeps one live owner: leaves read the same drafts, lines and TextAutosave as the index, with no second owner, patch call or read', () => {
    expect(leaf).toContain('ProfileSaveLine(line: line(field), identifier: "profile.\\(field.key)")')
    expect(editor).toContain('text: draft(.name)')
    expect(editor).toContain('text: draft(.username)')
    expect(editor).toContain('text: draft(.city)')
    expect(editor).toContain('text: draft(.email)')
    for (const field of ['name', 'username', 'city', 'email']) expect(editor).toContain(`onEnd: { commit(.${field}) }`)
    expect(profile.match(/@State private var drafts/g)).toHaveLength(1)
    expect(profile.match(/session\.api\.run\(\.accountPatch/g)).toHaveLength(1)
    expect(profile.match(/session\.api\.run\(\.accountGet\)/g)).toHaveLength(1)
    expect(profile).not.toMatch(/struct ProfileField\w*: View/)
  })

  it('has no Save control, saves on Enter or blur through the existing commit, and flushes the leaf field when it leaves', () => {
    expect(profile).not.toMatch(/Button\("Save|saveButton|\.confirmationAction|\.topBarTrailing/)
    expect(leaf).toContain('            leafShown = false\n            focused = nil\n            commit(field)\n')
    expect(leaf).toContain('.onAppear { leafShown = true }')
  })

  it('treats the visible index or leaf as visible for failure handling, and drops an open leaf when the verified account changes', () => {
    expect(profile).toContain('private var visible: Bool { indexShown || leafShown }')
    expect(profile).not.toMatch(/\bvisible = (true|false)/)
    expect(profile).toContain('.onChange(of: meScope(session)) { _, current in')
    expect(profile).toContain('if SaveEffects.mayHandle(startedFor: viewer, current: meScope(session), visible: visible) { session.handle(failure) }')
  })

  it('binds every write, including the blur and leaf-disappear flush, to the scope the drafts were filled for, so an old draft can never save under a new actor', () => {
    const commit = part(profile, '    private func commit(', '    private func owns(')
    expect(profile).toContain('@State private var scope: String?')
    expect(profile).toContain('            filled = true\n            scope = meScope(session)')
    expect(commit).toContain('let viewer = scope\n        guard SaveEffects.maySend(startedFor: viewer, current: meScope(session)), var state = autosaves[field] else { return }')
    expect(commit).not.toContain('let viewer = meScope(session)')
    expect(profile).toContain('.onChange(of: meScope(session)) { _, current in\n            open = nil\n            closeMobile()\n            if current != scope { scope = nil }\n        }')
    expect(profile).toContain('    private func closeMobile() {\n        mobileShown = false\n        mobile?.engine.depart()\n        mobile = nil\n    }')
    expect(openMobile).toContain('guard let viewer = meScope(session), viewer == scope else { return }')
    expect(openMobile).toContain('sameViewer: { [weak store] in store.flatMap { meScope($0) } == viewer })')
    expect(profile).toContain('Task { await write(field, send, patch, viewer) }')
  })

  it('shows the confirmed saved value on each row, Not set when empty, never an unconfirmed draft', () => {
    expect(profile).toContain('let value = autosaves[field]?.saved ?? normalized(field, canonical(field, details))')
    expect(profile).toContain('return value.isEmpty ? "Not set" : value')
    expect(row).toContain('Text(shown(field))')
    expect(row).not.toContain('draft(')
    expect(row).toContain('.accessibilityIdentifier("profile.row.\\(field.key)")')
    expect(row).toContain('.frame(minHeight: 44)')
  })

  it('preserves the real Rating link, the Mobile row (opens the dedicated Change mobile destination only when there is a number, otherwise stays read-only) and Add a child, and keeps the username rule with the Username leaf', () => {
    expect(index).toContain('Text(VamoFormat.levelSummary(ratings: me.ratings, tier: me.tier) ?? "Not set").epText(.secondary)')
    expect(mobileRow).toContain('let value = details.phoneText ?? details.phone ?? ""\n        if let phone = details.phone, !phone.isEmpty {\n            Button { openMobile(phone: phone, text: value) } label: {')
    expect(mobileRow).toContain('Text(ChangeMobileCopy.profileRow).epText(.primary)')
    expect(mobileRow).toContain('Image(systemName: "chevron.right")')
    expect(mobileRow).toContain('.buttonStyle(.plain)\n            .epRow()\n            .accessibilityIdentifier("account.phone")\n        } else {\n            staticRow(ChangeMobileCopy.profileRow, value)\n                .accessibilityIdentifier("account.phone")')
    expect(mobileRow.match(/accountPatch|accountGet|\.api\.run/g)).toBeNull()
    expect(index).not.toContain('staticRow("Mobile"')
    expect(index).toContain('if account.adultConfirmed && !data.hasChildren {')
    expect(index).toContain('.accessibilityIdentifier("profile.addChild")')
    expect(leaf).toContain('if field == .username {\n                    Text("Username: 3 to 20 letters, numbers, dots or underscores.")')
    expect(index).not.toContain('Username: 3 to 20')
    expect(profile).not.toContain('Profile details')
    expect(profile).not.toContain('Add rating')
    expect(profile).not.toContain('Email (optional)')
    expect(editor).toContain('KeypadField(label: "Email", placeholder: "", text: draft(.email)')
    expect(index).not.toMatch(/header:|Section\("/)
  })

  it('wires the shared focus ring to the real KeypadField focus without touching blur-save', () => {
    expect(profile).toContain('@State private var focused: Field?')
    expect(profile).toContain('if isFocused { focused = field } else if focused == field { focused = nil }')
    for (const field of ['name', 'username', 'city', 'email']) expect(editor).toContain(`onEnd: { commit(.${field}) }`)
    for (const field of ['name', 'username', 'city', 'email']) expect(editor).toContain(`isFocused: focus(.${field}))`)
    expect(editor.match(/isFocused: focus\(/g)).toHaveLength(4)
    expect(leaf).toContain('.onDisappear {\n            leafShown = false\n            focused = nil\n            commit(field)\n        }')
    expect(profile).not.toMatch(/FocusState|@FocusState|becomeFirstResponder|resignFirstResponder/)
  })

  it('draws the portrait at the measured r6 size of 96pt', () => {
    expect(index).toContain('PhotoButton(playerId: nil, name: details.displayName, photoUrl: details.photoUrl, size: 96, saved: reload)')
    expect(index).not.toContain('size: 112')
  })

  it('is styled only through the shared Emerald & Pearl foundation: EPScreen shell, epRow, epText roles, the foundation field tokens, and no local colors, hexes or color-scheme overrides', () => {
    const saveLine = part(settings, 'private struct ProfileSaveLine', 'struct NotificationsSettingsScreen')
    expect(index).toContain('EPScreen(title: "Profile") {\n            List {')
    expect(leaf).toContain('EPScreen(title: field.title) {\n            List {')
    expect(index.match(/\.epRow\(\)/g)!.length).toBeGreaterThanOrEqual(3)
    expect(part(profile, '    private func staticRow(', '    private func fieldRow(')).toContain('.epRow()')
    expect(row).toContain('.epRow()')
    expect(row).toContain('.epText(.primary)')
    expect(row).toContain('.epText(.secondary)')
    expect(editor).toContain('EPFieldBox(focused: focused == field) {\n            switch field {')
    expect(editor).toContain('EPFieldPrefix(text: "@")')
    expect(profile).not.toMatch(/inputBox|EP\.pearl|EP\.line|Geometry\.|strokeBorder|RoundedRectangle/)
    for (const text of [profile, saveLine]) {
      expect(text).not.toMatch(/Color\(hex:|Color\(red:|#[0-9A-Fa-f]{6}\b|preferredColorScheme|colorScheme|\.foregroundStyle\(\.(secondary|orange|red|primary)|\.tint\(|Form \{|\.listStyle|\.scrollContentBackground|FormField\(/)
    }
    expect(saveLine).toContain('.epText(.destructive).accessibilityIdentifier(identifier + ".error")')
    for (const id of ['.saving', '.saved', '.unconfirmed', '.error']) expect(saveLine).toContain(`identifier + "${id}"`)
    expect(settings.match(/SaveLineText\(/g)!.length).toBeGreaterThan(0)
    expect(profile).not.toContain('SaveLineText(')
  })
})
