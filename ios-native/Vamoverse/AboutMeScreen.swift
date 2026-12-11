import SwiftUI
import VamoKit

struct AboutMeScreen: View {
    let initial: String?
    let reload: @MainActor () async -> Void
    let close: (@MainActor () -> Void)?
    @Environment(SessionStore.self) private var session
    @Environment(Toasts.self) private var toasts
    @Environment(\.dismiss) private var dismiss
    @State private var draft: String
    @State private var saved: String?

    init(initial: String?, reload: @escaping @MainActor () async -> Void, close: (@MainActor () -> Void)? = nil) {
        self.initial = initial
        self.close = close
        self.reload = reload
        _draft = State(initialValue: initial ?? "")
        _saved = State(initialValue: initial)
    }

    var body: some View {
        EPPageScreen(title: nil, header: {
            EPPageHeader(title: AboutMe.title, back: { if let close { close() } else { dismiss() } })
        }) {
            ScrollView {
                VStack(alignment: .leading, spacing: 8) {
                    Text(AboutMe.title).font(.footnote.weight(.medium)).epText(.primary).accessibilityHidden(true)
                    TextEditor(text: $draft)
                        .frame(minHeight: 138)
                        .scrollContentBackground(.hidden)
                        .padding(8)
                        .background(EP.white, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
                        .overlay(RoundedRectangle(cornerRadius: 10, style: .continuous).strokeBorder(EP.sage, lineWidth: 1))
                        .accessibilityLabel(AboutMe.title)
                        .accessibilityIdentifier("aboutMe.editor")
                        .onChange(of: draft) { _, text in
                            let clamped = AboutMe.clamp(text)
                            if clamped != text { draft = clamped }
                        }
                    Text(AboutMe.counter(draft))
                        .font(.footnote).epText(.secondary)
                        .frame(maxWidth: .infinity, alignment: .trailing)
                        .accessibilityIdentifier("aboutMe.counter")
                    Text(AboutMe.caption).font(.footnote).epText(.secondary).accessibilityIdentifier("aboutMe.caption")
                }
                .padding(16)
            }
            .padding(.top, 19)
        }
        .toolbar(.hidden, for: .navigationBar)
        .task(id: draft) {
            guard AboutMe.shouldSave(draft: draft, saved: saved) else { return }
            try? await Task.sleep(for: .milliseconds(AboutMe.autosaveDelayMilliseconds))
            guard !Task.isCancelled else { return }
            await save(draft)
        }
        .onDisappear {
            let pending = draft
            if AboutMe.shouldSave(draft: pending, saved: saved) { Task { await save(pending) } }
        }
    }

    private func save(_ text: String) async {
        guard AboutMe.shouldSave(draft: text, saved: saved) else { return }
        let wire = AboutMe.wire(text)
        let done: Ignored? = await perform(session, toasts, refresh: false, { () async throws(APIError) in
            try await session.api.run(.accountAboutMe, AboutMeInput(aboutMe: wire))
        })
        guard done != nil else { return }
        saved = wire
        await reload()
    }
}
