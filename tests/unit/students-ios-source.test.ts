import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

const crew = readFileSync('ios-native/Vamoverse/CrewScreen.swift', 'utf8')
const detail = readFileSync('ios-native/Vamoverse/StudentScreen.swift', 'utf8')
const models = readFileSync('ios-native/VamoKit/Sources/VamoKit/ProviderCommands.swift', 'utf8')
const inviteSheet = readFileSync('ios-native/Vamoverse/InviteSheet.swift', 'utf8')
const inviteFlow = readFileSync('ios-native/VamoKit/Sources/VamoKit/InviteFlow.swift', 'utf8')

describe('Native Students and Players source contract', () => {
  it('shows family-grouped sections through the existing order and the live filter, with the new empty texts', () => {
    expect(crew).toContain('let groups = StudentFamilies.shown(data.clients, filter: filter, groupId: groupId, query: search)')
    expect(crew).toContain('StudentFamilies.groupChips(data.clients)')
    expect(crew).toContain('students.more')
    expect(crew).toContain('let shown = groups.flatMap(\\.clients)')
    expect(crew).toContain('ForEach(Array(group.clients.enumerated()), id: \\.element.playerId)')
    expect(crew).toContain('ClientsListInput(includeArchived: true, booked: true)')
    expect(crew).not.toContain('onSubmit(of: .search)')
    expect(crew).not.toContain('.id(query)')
    expect(crew).toContain('.onChange(of: session.signInGeneration) { _, _ in search = "" }')
    expect(crew).toContain('Text(data.clients.isEmpty ? (isHitterOnly ? "No players yet." : "No students yet.") : "No one matches.")')
    expect(crew).not.toContain('Section("Current")')
    expect(crew).not.toContain('Section("Past")')
    expect(crew).toContain('NavigationLink(value: AppLink.invite)')
    expect(crew).toContain('.accessibilityIdentifier("students.invite")')
  })

  it('leaves a tab-bar-plus end spacer after the last section so the final row scrolls above the bar', () => {
    expect(crew).toContain('Color.clear.frame(height: 107)')
    expect(crew).toContain('.accessibilityIdentifier("students.endSpacer")')
    const tail = crew.slice(crew.indexOf('ForEach(groups)'))
    expect(tail).toContain('students.endSpacer')
    const spacer = tail.slice(tail.indexOf('Color.clear.frame(height: 107)'), tail.indexOf('students.endSpacer'))
    expect(spacer).toContain('.listRowSeparator(.hidden)')
    expect(spacer).toContain('.listRowInsets(EdgeInsets())')
    expect(spacer).toContain('.accessibilityHidden(true)')
  })

  it('shows Search as a boxed sage-bordered field directly under the header on entry, not a collapsed searchable', () => {
    expect(crew).not.toContain('.searchable(')
    expect(crew).toContain('                searchField')
    expect(crew).not.toContain('Image(systemName: "magnifyingglass")')
    expect(crew).toContain('.background(EP.white, in: RoundedRectangle(cornerRadius: 10, style: .continuous))')
    expect(crew).toContain('strokeBorder(EP.sage, lineWidth: 1)')
    expect(crew).toContain('TextField(isHitterOnly ? "Search players or parents" : "Search students or parents", text: $search')
    expect(crew).toContain('.accessibilityLabel(isHitterOnly ? "Search players" : "Search students")')
    expect(crew).toContain('.accessibilityIdentifier("students.search")')
    expect(crew).toContain('.accessibilityLabel("Clear search")')
    expect(crew).toContain('.frame(minHeight: 44)')
  })

  it('floats the More dropdown above the List from the header scope so every row shows', () => {
    expect(crew).not.toContain('Group {')
    expect(crew).toContain('VStack(spacing: 0) {\n                VStack(spacing: 0) {')
    expect(crew).toContain('Color.clear.frame(height: 0)')
    expect(crew).toContain('MoreCardTopKey')
    expect(crew).toContain('coordinateSpace(name: "roster")')
    expect(crew).toContain('if moreOpen, chips.count > 1')
    expect(crew).toContain('Spacer().frame(height: moreCardTop)')
    expect(crew).not.toContain('ScrollView {')
    expect(crew).not.toContain('maxHeight')
    expect(crew).toContain('Text(title).font(.subheadline.weight(.semibold)).lineLimit(1).frame(maxWidth: 94)')
    expect(crew).toContain('.frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)')
  })

  it('draws each roster row as one full-width button with the portrait, the name, the next or last lesson fact and a dark chevron, and nothing else', () => {
    const row = crew.slice(crew.indexOf('private struct ClientRow'), crew.indexOf('private struct ContactPicker'))
    expect(row).toContain('NavigationLink(value: AppLink.student(id: client.playerId))')
    expect(row).not.toContain('navigator.open(AppLink.student')
    expect(row).toContain('StudentRowAvatar(name: client.playerName, photoUrl: client.photoUrl)')
    expect(row).toContain('Image(systemName: "person.fill")')
    expect(row).toContain('.frame(width: 30, height: 30)')
    expect(row).toContain('Avatar(name: name, photoUrl: photoUrl, size: 30)')
    expect(row).toContain('.listRowSeparator(.hidden)')
    expect(row).toContain('EPCardDivider().padding(.horizontal, 8)')
    expect(row).toContain('if !last { EPCardDivider()')
    expect(crew).toContain('last: index == group.clients.count - 1')
    expect(row).toContain('Image(systemName: "chevron.right").font(.footnote.weight(.semibold)).foregroundStyle(EP.ink)')
    expect(row).toContain('Text(client.playerName).font(.subheadline.weight(.bold)).lineLimit(1)')
    expect(row).toContain('StudentFact.text(client, timeZone: timeZone)')
    expect(row).toContain('.accessibilityIdentifier("student.\\(client.playerName)")')
    expect(row).toContain('.frame(minHeight: 44)')
    for (const gone of ['owedCents', 'notPaid', 'Message', 'message', 'Private notes', 'clientsUpdate', 'messagesStart', 'KeypadField', 'whoText', 'upcomingText']) expect(row).not.toContain(gone)
  })

  it('uses the same search rule as the Web list: name, contact name or username prefix, with a leading @ meaning username only', () => {
    const list = readFileSync('src/app/(app)/students/student-list.tsx', 'utf8')
    expect(list).toContain('p.searchUsername.toLowerCase().startsWith(bare)')
    expect(list).toContain('p.name.toLowerCase().includes(bare) || p.contactName.toLowerCase().includes(bare) || p.searchUsername.toLowerCase().startsWith(bare)')
  })

  it('takes the photo only from the authorized client read', () => {
    expect(crew).not.toMatch(/photoUrl:\s*(client\.playerName|"[^"]*")/)
  })
})

describe('Native student detail source contract', () => {
  it('decodes the authorized last-attended time the server already sends, and shows its provider-local date through the same fact formatter', () => {
    expect(models).toContain('public let lastSessionAt: Date?')
    expect(detail).toContain('try await api.run(.providerSettings)')
    expect(detail).toContain('Text(StudentFact.last(last, timeZone: data.timeZone)).accessibilityIdentifier("student.lastLesson")')
    expect(detail).toContain('if let last = student.lastSessionAt {')
    expect(detail).not.toMatch(/lastSessionAt[^\n]*(paid|amount|payment)/i)
  })

  it('says No upcoming lessons for an empty upcoming list, never that nothing was booked', () => {
    expect(detail).toContain('Text(StudentFact.noUpcoming)')
    expect(detail).not.toContain('No lessons booked.')
  })

  it('keeps the existing upcoming list, Message, payments and camps, and moves the private notes editor here from the roster row with the same command', () => {
    for (const kept of ['student.message', 'student.header', 'student.comingUp', 'AppLink.manageSession(id: sessionId)', 'AppLink.manageEvent(id: camp.eventId, tab: "signups")']) expect(detail).toContain(kept)
    expect(detail).toContain('StudentNotesEditor(playerId: student.playerId, notes: student.notes, reload: reload)')
    expect(detail).toContain('ClientNotesInput(playerId: playerId, notes: draft.isEmpty ? nil : draft)')
    expect(detail).toContain('try await session.api.run(.clientsUpdate')
    expect(detail).toContain('.accessibilityIdentifier("student.notes")')
  })
})

describe('Native student detail overflow frames', () => {
  it('shows the username as an @handle line under the name for adult students (frame 126)', () => {
    expect(models).toContain('public let contactUsername: String?')
    expect(detail).toContain('if !student.junior, let handle = student.contactUsername { Text("@\\(handle)").font(.subheadline).foregroundStyle(SagePaint.secondaryText) }')
  })

  it('opens the More overflow as an opaque bordered card under the chip row (frame 122)', () => {
    expect(crew).toContain('@State private var moreOpen = false')
    expect(crew).toContain('@State private var moreCardTop: CGFloat = 400')
    expect(crew).toContain('private func chipBar(_ chips: [ClientGroup]) -> some View')
    expect(crew).toContain('                chipBar(chips)')
    expect(crew).toContain('Button { moreOpen.toggle() }')
    expect(crew).toContain('.frame(width: 169)')
    expect(crew).toContain('Spacer().frame(width: 160)')
    expect(crew).toContain('Image(systemName: "chevron.right").font(.footnote.weight(.semibold)).foregroundStyle(SagePaint.secondaryText)')
    expect(crew).not.toContain('Rectangle().fill(EP.hairline).frame(height: 1)')
    expect(crew).toContain('.frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)')
    expect(crew).not.toContain('Menu {')
  })

  it('labels the prepaid section in small caps gray (frame 126)', () => {
    expect(detail).toContain('Text(prepaid.title.uppercased()).font(.system(size: 9))')
  })

  it('labels the progress section in small caps gray like prepaid (frame 35)', () => {
    expect(detail).toContain('Text(ProgressRadar.sectionTitle.uppercased()).font(.system(size: 12.5))')
    expect(detail).not.toContain('SageHeader(ProgressRadar.sectionTitle)')
  })

  it('draws the radar web in hairline gray with the mint polygon fill (frame 35)', () => {
    const view = readFileSync('ios-native/Vamoverse/ProgressRadarView.swift', 'utf8')
    expect(view).toContain('context.stroke(path, with: .color(EP.hairline), lineWidth: 1)')
    expect(view).toContain('context.stroke(spoke, with: .color(EP.hairline), lineWidth: 1)')
    expect(view).toContain('context.fill(shape, with: .color(EP.radarFill))')
    expect(view).not.toContain('EP.radarWeb')
  })

  it('uses the shared F15 page header; Invite options sheet hands off to pushed Availability (frames 35/36/129, 6.4 capture re-aim)', () => {
    expect(detail).toContain('EPPageScreen(title: nil, header: {')
    expect(detail).toContain('EPPageHeader(title: student.playerName, back: { navigator.pop() }')
    expect(detail).toContain('avatar: AnyView(Avatar(name: student.playerName, photoUrl: student.photoUrl, size: 26))')
    expect(detail).toContain('.sheet(isPresented: $inviting) { InviteSheet(')
    expect(detail).not.toContain('.navigationDestination(isPresented: $inviting)')
    expect(detail).toContain('@State private var inviteBook: InviteTargets.Player?')
    expect(detail).toContain('onPrivate: { inviteBook = $0 }')
    expect(detail).not.toContain('.navigationTitle(student.playerName)')
    expect(inviteSheet).not.toContain('NavigationStack')
    expect(crew).toContain('EPPageHeader(title: isHitterOnly ? "Players" : "Students", back: { navigator.pop() })')
    expect(crew).toContain('EPPageHeader(title: "Invite", back: { navigator.pop() })')
    expect(crew).not.toContain('ToolbarItem')
    expect(crew).not.toContain('.navigationTitle(isHitterOnly')
    const sent = readFileSync('ios-native/Vamoverse/InviteSentScreen.swift', 'utf8')
    expect(sent).toContain('EPPageHeader(title: "Invite sent", back: { navigator.pop() })')
    expect(sent).not.toContain('.navigationTitle(')
    const levels = readFileSync('ios-native/Vamoverse/ProgressRadarView.swift', 'utf8')
    expect(levels).toContain('EPPageHeader(title: ProgressRadar.setLevelsTitle, back: { navigator.pop() })')
    const coachCtx = readFileSync('ios-native/Vamoverse/CoachProfileContext.swift', 'utf8')
    expect(coachCtx).toContain('.sheet(isPresented: $store.inviting)')
    expect(coachCtx).not.toContain('.navigationDestination(isPresented: $store.inviting)')
    expect(coachCtx).toContain('var inviteBook: InviteTargets.Player?')
    const inbox = readFileSync('ios-native/Vamoverse/InboxScreens.swift', 'utf8')
    expect(inbox).toContain('.sheet(isPresented: $showInvite)')
    expect(inbox).not.toContain('.navigationDestination(isPresented: $showInvite)')
    const pearl = readFileSync('ios-native/Vamoverse/EmeraldPearl.swift', 'utf8')
    expect(pearl).toMatch(/Button\("Close"\)[\s\S]{0,120}\.foregroundStyle\(EP\.green\)/)
    const book = readFileSync('ios-native/Vamoverse/AvailabilityBookScreen.swift', 'utf8')
    expect(book).toContain('.navigationDestination(item: $confirming) { slot in')
    expect(book).not.toContain('.sheet(item: $confirming)')
    expect(book).not.toContain('NavigationStack {')
  })

  it('renders Message and Invite as text-only 48pt side-by-side buttons on 17pt margins (frame 35)', () => {
    expect(detail).toContain('Text("Message").fontWeight(.semibold).frame(maxWidth: .infinity, minHeight: 48)')
    expect(detail).not.toContain('Label("Message", systemImage:')
    expect(detail).toContain('HStack(spacing: 8)')
    expect(detail).toContain('ScrollView {')
    expect(detail).toContain('.padding(.horizontal, 17)')
    expect(detail).not.toContain('listRowInsets')
    expect(detail).not.toContain('return List {')
  })

  it('renders Set levels as a full-width outline button (frames 135/137/138)', () => {
    expect(detail).toContain('Text(ProgressRadar.setLevelsTitle).fontWeight(.semibold).frame(maxWidth: .infinity, minHeight: 48)')
    expect(detail).toContain('.buttonStyle(EPButtonStyle(role: .outlined))')
  })

  it('pushes Invite sent on the main stack, not inside the sheet (frame 129)', () => {
    const sheet = readFileSync('ios-native/Vamoverse/InviteSheet.swift', 'utf8')
    const book = readFileSync('ios-native/Vamoverse/AvailabilityBookScreen.swift', 'utf8')
    expect(sheet).toContain('var onPrivate: (@MainActor (InviteTargets.Player) -> Void)? = nil')
    expect(sheet).toContain('dismiss(); onPrivate?(player)')
    expect(sheet).toContain('.epSheetPresentation(height: 370)')
    expect(sheet).not.toContain('privateOpen')
    expect(book).toContain('var pushSent: (@MainActor (InviteSent) -> Void)? = nil')
    expect(book).toContain('.onChange(of: sent)')
    expect(detail).toContain('@State private var sentInvite: InviteSent?')
    expect(detail).toContain('.navigationDestination(item: $sentInvite)')
    expect(detail).toContain('pushSent: { sentInvite = $0 }')
    expect(detail).toContain('invite: InviteContext(player: book, coachName: data.settings.displayName')
  })

  it('keeps prepaid pack rows to one line on the student page (frame 138)', () => {
    expect(detail).toContain('PrepaidRowsView(prepaid: prepaid, showUseBy: false)')
  })

  it('never force-unwraps invite targets in an eagerly-evaluated destination (P0 crash fix)', () => {
    expect(inviteSheet).not.toContain('targets!')
    expect(inviteSheet).toContain('return ScrollView {')
    expect(inviteSheet).toContain('.padding(.horizontal, 17)')
    expect(inviteSheet).not.toContain('return List {')
    expect(inviteSheet).not.toContain('privateOpen')
    expect(inviteFlow).toContain('seen.insert(row.id)')
  })

  it('lays the thread info rows at the mock insets (frame 16)', () => {    const look = readFileSync('ios-native/Vamoverse/ChatLook.swift', 'utf8')
    expect(look).toContain('.listRowInsets(EdgeInsets(top: 0, leading: 0, bottom: 0, trailing: 18))')
    expect(look).toContain('.alignmentGuide(.listRowSeparatorLeading) { _ in ChatLook.separatorLeading }')
    const inbox16 = readFileSync('ios-native/Vamoverse/InboxScreens.swift', 'utf8')
    expect(inbox16.match(/\.padding\(\.leading, 18\)/g)?.length).toBeGreaterThanOrEqual(4)
    expect(inbox16).not.toContain('DirectSettingsSpec.iconColumn + DirectSettingsSpec.iconGap')
  })

  it('draws a hairline between the credentials rows (frame 144)', () => {
    const provider = readFileSync('ios-native/Vamoverse/ProviderScreen.swift', 'utf8')
    expect(provider).toContain('ForEach(Array(certifications.enumerated()), id: \\.offset) { index, cert in')
    expect(provider).toContain('if index > 0 { Divider() }')
  })
})
