import EventKit
import EventKitUI
import AuthenticationServices
import SwiftUI
import VamoKit

struct Loaded<T: Sendable, Content: View>: View {
    let load: @MainActor () async throws(APIError) -> T
    var otherAccountTitle = "This booking is on another account"
    @ViewBuilder let content: (T, _ reload: @escaping @MainActor () async -> Void) -> Content
    @State private var value: T?
    @State private var error: APIError?
    @Environment(SessionStore.self) private var session
    @Environment(\.scenePhase) private var scenePhase

    var body: some View {
        Group {
            if let value {
                content(value, reload)
            } else if let error {
                ContentUnavailableView {
                    Label(error.code == "network" ? "Can’t reach Vamoverse" : error.reason == "booking_other_account" ? otherAccountTitle : "Something went wrong", systemImage: "exclamationmark.triangle")
                } description: {
                    Text(error.message)
                } actions: {
                    Button("Try again") { Task { await reload() } }.buttonStyle(.borderedProminent)
                    if error.reason == "booking_other_account" {
                        Button("Sign out", role: .destructive) { session.signOut() }
                    }
                }
            } else {
                ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
            }
        }
        .task { await reload() }
        .onChange(of: scenePhase) { _, phase in if phase == .active, value != nil { Task { await reload() } } }
    }

    @MainActor
    private func reload() async {
        do {
            value = try await load()
            error = nil
        } catch {
            session.handle(error)
            if value == nil { self.error = error }
        }
    }
}

extension View {
    @MainActor
    func perform<T>(_ session: SessionStore, _ toasts: Toasts, onError: ((APIError) -> Void)? = nil,
                    _ action: @MainActor () async throws(APIError) -> T) async -> T? {
        do { return try await action() } catch {
            session.handle(error)
            toasts.error(error)
            onError?(error)
            return nil
        }
    }
}

struct FieldError: Equatable {
    let field: String
    let message: String

    init?(_ error: APIError) {
        guard let field = error.detail("field") else { return nil }
        self.field = field
        self.message = error.message
    }
}

struct FieldErrorText: View {
    let error: FieldError?
    let field: String

    var body: some View {
        if let error, error.field == field {
            Text(error.message).font(.caption).foregroundStyle(.red).accessibilityIdentifier("fieldError.\(field)")
        }
    }
}

struct StatusBadge: View {
    let text: String
    var variant: String = "muted"

    var body: some View {
        Text(text)
            .font(.caption.weight(.medium))
            .fixedSize(horizontal: false, vertical: true)
            .padding(.horizontal, 8)
            .padding(.vertical, 3)
            .foregroundStyle(foreground)
            .background(background, in: Capsule())
    }

    private var foreground: Color {
        switch variant {
        case "success": .green
        case "warning": .orange
        case "error": .red
        default: .secondary
        }
    }

    private var background: Color { foreground.opacity(0.14) }
}

struct SessionRow<Aside: View>: View {
    let session: SessionView
    var showPrice = true
    @ViewBuilder var aside: () -> Aside

    var body: some View {
        AdaptiveStack {
            VStack(alignment: .leading, spacing: 3) {
                Text(VamoFormat.sessionRange(start: session.startsAt, end: session.endsAt, timeZone: session.timezone))
                    .font(.subheadline).foregroundStyle(.secondary)
                Text(session.title).font(.headline).strikethrough(session.isCancelled)
                Text(details).font(.caption).foregroundStyle(.secondary)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            if session.isCancelled { StatusBadge(text: "Cancelled", variant: "error") } else { aside() }
        }
        .padding(.vertical, 4)
        .accessibilityElement(children: .combine)
    }

    private var details: String {
        [Labels.shared.offeringKind(session.kind),
         VamoFormat.levelLabel(system: session.levelSystem, min: session.levelMin, max: session.levelMax),
         session.locationName,
         showPrice ? VamoFormat.priceLabel(cents: session.priceCents, methods: session.methods) : nil]
            .compactMap { $0 }.joined(separator: " · ")
    }
}

extension SessionRow where Aside == StatusBadge {
    init(session: SessionView, showPrice: Bool = true) {
        self.init(session: session, showPrice: showPrice) {
            StatusBadge(text: VamoFormat.seatsLabel(taken: session.seatsTaken, capacity: session.capacity, waitlist: session.waitlistCount),
                        variant: session.isFull ? "muted" : "success")
        }
    }
}

struct SessionDetails: View {
    let session: SessionView
    var showSeats = true

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            row("calendar") { Text(VamoFormat.sessionRange(start: session.startsAt, end: session.endsAt, timeZone: session.timezone)) }
            if let place = session.locationName {
                row("mappin.and.ellipse") {
                    VStack(alignment: .leading, spacing: 2) {
                        Link(place, destination: mapsURL(place)).underline()
                        if let address = session.locationAddress, !address.isEmpty { Text(address).foregroundStyle(.secondary) }
                        if let note = session.locationNote, !note.isEmpty { Text(note).foregroundStyle(.secondary) }
                        if session.courtStatus == "booked" {
                            Text("Court booked" + (session.courtConfirmation.map { " · #\($0)" } ?? "")).foregroundStyle(.green)
                        }
                        if session.courtStatus == "walk_up" { Text("First-come courts: arrive a few minutes early.").foregroundStyle(.secondary) }
                    }
                }
            }
            row("dollarsign.circle") {
                VStack(alignment: .leading, spacing: 2) {
                    Text(VamoFormat.priceLabel(cents: session.priceCents, methods: session.methods))
                    if !priceNotes.isEmpty { Text(priceNotes).foregroundStyle(.secondary) }
                }
            }
            row("person.2") {
                VStack(alignment: .leading, spacing: 2) {
                    Text(kindLine)
                    if showSeats {
                        Text(VamoFormat.seatsLabel(taken: session.seatsTaken, capacity: session.capacity, waitlist: session.waitlistCount)).foregroundStyle(.secondary)
                    }
                }
            }
            if let note = session.note, !note.isEmpty {
                Text(note).padding(10).frame(maxWidth: .infinity, alignment: .leading).background(Color.yellow.opacity(0.15), in: RoundedRectangle(cornerRadius: 8))
            }
            if let description = session.description, !description.isEmpty { Text(description).foregroundStyle(.secondary) }
            if session.priceCents > 0 {
                Text(VamoFormat.policyLabel(windowHours: session.cancelWindowHours, lateFeePct: session.lateCancelFeePct, noShowPct: session.noShowFeePct))
                    .font(.caption).foregroundStyle(.secondary)
            }
        }
        .font(.subheadline)
    }

    private var priceNotes: String {
        guard session.priceCents > 0 else { return "" }
        return [session.cardTiming == "after_session" && session.methods.contains("card") ? Labels.shared.cardTiming("after_session") : nil,
                session.acceptsCredits ? "package credits accepted" : nil].compactMap { $0 }.joined(separator: " · ")
    }

    private var kindLine: String {
        var line = Labels.shared.offeringKind(session.kind)
        if let level = VamoFormat.levelLabel(system: session.levelSystem, min: session.levelMin, max: session.levelMax) { line += " · \(level)" }
        if session.audience != "adults" { line += session.audience == "juniors" ? " · Juniors" : " · Adults and juniors" }
        return line
    }

    private func mapsURL(_ place: String) -> URL {
        let query = [place, session.locationAddress].compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: ", ")
        var components = URLComponents(string: "https://maps.apple.com/")!
        components.queryItems = [URLQueryItem(name: "q", value: query)]
        return components.url!
    }

    private func row(_ icon: String, @ViewBuilder content: () -> some View) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 10) {
            Image(systemName: icon).frame(width: 18).foregroundStyle(.secondary).accessibilityHidden(true)
            content()
        }
    }
}

struct HostedPage: Identifiable, Equatable {
    let id = UUID()
    let url: URL
}

extension View {
    func checkoutSession(_ page: Binding<HostedPage?>, onClose: @escaping (URL?) -> Void) -> some View {
        modifier(CheckoutSession(page: page, onClose: onClose))
    }
}

private struct CheckoutSession: ViewModifier {
    @Binding var page: HostedPage?
    let onClose: (URL?) -> Void
    @Environment(\.webAuthenticationSession) private var webAuthenticationSession

    func body(content: Content) -> some View {
        content.task(id: page?.id) {
            guard let url = page?.url else { return }
            let returned = try? await webAuthenticationSession.authenticate(using: url, callbackURLScheme: "vamoverse", preferredBrowserSession: .ephemeral)
            page = nil
            onClose(returned)
        }
    }
}

struct CalendarSheet: UIViewControllerRepresentable {
    let title: String
    let start: Date
    let end: Date
    let location: String?
    let url: URL
    let onFinish: () -> Void

    func makeUIViewController(context: Context) -> EKEventEditViewController {
        let store = EKEventStore()
        let event = EKEvent(eventStore: store)
        event.title = title
        event.startDate = start
        event.endDate = end
        event.location = location
        event.url = url
        let controller = EKEventEditViewController()
        controller.eventStore = store
        controller.event = event
        controller.editViewDelegate = context.coordinator
        return controller
    }

    func updateUIViewController(_ controller: EKEventEditViewController, context: Context) {}
    func makeCoordinator() -> Coordinator { Coordinator(onFinish: onFinish) }

    final class Coordinator: NSObject, EKEventEditViewDelegate {
        let onFinish: () -> Void
        init(onFinish: @escaping () -> Void) { self.onFinish = onFinish }
        func eventEditViewController(_ controller: EKEventEditViewController, didCompleteWith action: EKEventEditViewAction) { onFinish() }
    }
}

struct Card<Content: View>: View {
    @ViewBuilder let content: () -> Content

    var body: some View {
        VStack(alignment: .leading, spacing: 12, content: content)
            .padding(16)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(Color(.secondarySystemGroupedBackground), in: RoundedRectangle(cornerRadius: 16))
    }
}

private struct SelectAllOnFocus: ViewModifier {
    let text: String
    @FocusState private var focused: Bool
    @State private var pending = false

    func body(content: Content) -> some View {
        content
            .focused($focused)
            .onChange(of: text) { pending = false }
            .onChange(of: focused) { _, now in
                pending = now && !text.isEmpty
                guard pending else { return }
                DispatchQueue.main.async {
                    guard pending else { return }
                    pending = false
                    UIApplication.shared.sendAction(#selector(UIResponder.selectAll(_:)), to: nil, from: nil, for: nil)
                }
            }
    }
}

private struct SelectOnFocusIf: ViewModifier {
    let on: Bool
    let text: String
    func body(content: Content) -> some View {
        if on { content.selectAllOnFocus(text) } else { content }
    }
}

extension View {
    func selectAllOnFocus(_ text: String) -> some View { modifier(SelectAllOnFocus(text: text)) }
}

struct FormField: View {
    let label: String
    @Binding var text: String
    var prompt: String = ""
    var multiline = false
    var keyboard: UIKeyboardType = .default
    var hint: String?

    init(_ label: String, text: Binding<String>, prompt: String = "", multiline: Bool = false, keyboard: UIKeyboardType = .default, hint: String? = nil) {
        self.label = label
        self._text = text
        self.prompt = prompt
        self.multiline = multiline
        self.keyboard = keyboard
        self.hint = hint
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(label).font(.subheadline).foregroundStyle(.secondary)
            Group {
                if multiline { TextField(prompt, text: $text, axis: .vertical).lineLimit(3...8) } else { TextField(prompt, text: $text) }
            }
            .keyboardType(keyboard)
            .modifier(SelectOnFocusIf(on: keyboard == .decimalPad, text: text))
            .accessibilityLabel(label)
            if let hint { Text(hint).font(.caption).foregroundStyle(.secondary) }
        }
    }
}

struct AdaptiveStack<Content: View>: View {
    var spacing: CGFloat = 12
    @ViewBuilder let content: () -> Content
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        let layout = typeSize.isAccessibilitySize
            ? AnyLayout(VStackLayout(alignment: .leading, spacing: spacing / 2))
            : AnyLayout(HStackLayout(alignment: .top, spacing: spacing))
        layout(content)
    }
}

struct SharedFile: Identifiable {
    let url: URL
    var id: URL { url }
}

func writeShareFile(_ export: CSVExport) -> URL? {
    let name = export.filename.replacingOccurrences(of: "/", with: "-")
    let url = FileManager.default.temporaryDirectory.appending(path: name.isEmpty ? "export.csv" : name)
    do { try Data(export.csv.utf8).write(to: url, options: .atomic) } catch { return nil }
    return url
}

struct ActivitySheet: UIViewControllerRepresentable {
    let items: [Any]
    func makeUIViewController(context: Context) -> UIActivityViewController { UIActivityViewController(activityItems: items, applicationActivities: nil) }
    func updateUIViewController(_ controller: UIActivityViewController, context: Context) {}
}
