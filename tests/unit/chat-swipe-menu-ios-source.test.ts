import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

const inbox = readFileSync('ios-native/Vamoverse/InboxScreens.swift', 'utf8')
const list = readFileSync('ios-native/VamoKit/Sources/VamoKit/ChatList.swift', 'utf8')

describe('iOS chat list swipe opens a More sheet with the thread actions', () => {
  it('derives the sheet rows from the read toggle, the mute flag, and the server delete', () => {
    expect(list).toContain('public static func menuRows(_ thread: MessageThread) -> [ChatSwipe] {')
    expect(list).toContain('[rightSwipe(thread), muteRow(thread), leftSwipe(thread)].compactMap { $0 }')
    expect(list).toContain('return thread.muted ? .unmute : .mute')
  })

  it('adds a More swipe that opens a sheet named after the chat with those rows', () => {
    expect(inbox).toContain('Button("More") { moreThread = thread }')
    expect(inbox).toContain('.accessibilityIdentifier("chat.swipe.more")')
    expect(inbox).toContain('.sheet(item: $moreThread) { thread in menuSheet(thread) }')
    expect(inbox).toContain('Text(thread.title).font(.headline)')
    expect(inbox).toContain('.accessibilityIdentifier("chat.menu.title")')
    expect(inbox).toContain('ForEach(ChatList.menuRows(thread), id: \\.self) { swipe in')
    expect(inbox).toContain('Button(role: swipe == .delete ? .destructive : nil) {')
    expect(inbox).toContain('Text(swipe.label)')
    expect(inbox).toContain('.buttonStyle(.plain)')
    expect(inbox).toContain('.accessibilityIdentifier("chat.menu.\\(swipe.label.lowercased())")')
  })

  it('puts Read and Mute together on the leading swipe and More alone on trailing', () => {
    expect(inbox).toContain('Button(right.label) { Task { await apply(right, to: thread) } }')
    expect(inbox).toContain('if let mute = ChatList.muteRow(thread) {')
    expect(inbox).toContain('Button(mute.label) { Task { await apply(mute, to: thread) } }')
    expect(inbox).toContain('.accessibilityIdentifier("chat.swipe.\\(mute.label.lowercased())")')
    expect(inbox).toContain('Button("More") { moreThread = thread }')
    expect(inbox).toContain('moreThread = nil')
    expect(inbox).toContain('Task { await apply(swipe, to: thread) }')
  })

  it('keeps server delete out of the swipes and in More', () => {
    expect(list).toContain('guard isKnownKind(thread.kind), thread.swipeLeft == "delete" else { return nil }')
    expect(inbox).not.toContain('chat.swipe.delete')
  })
})
