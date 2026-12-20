import SwiftUI
import VamoKit

struct VisitorSignUp {
    let start: @MainActor (Resume) -> Void
}

private struct VisitorSignUpKey: EnvironmentKey {
    static var defaultValue: VisitorSignUp? { nil }
}

extension EnvironmentValues {
    var visitorSignUp: VisitorSignUp? {
        get { self[VisitorSignUpKey.self] }
        set { self[VisitorSignUpKey.self] = newValue }
    }
}

extension AppLink {
    var isVisitorPage: Bool {
        switch self {
        case .provider, .session, .event, .draw, .qrConnect: true
        default: false
        }
    }
}

struct VisitorShell: View {
    let link: AppLink
    @Environment(Navigator.self) private var navigator
    @State private var path: [AppLink] = []
    @State private var signingIn = false

    var body: some View {
        NavigationStack(path: $path) {
            VisitorDestination(link: link)
                .toolbar { signInButton }
                .navigationDestination(for: AppLink.self) { VisitorDestination(link: $0).toolbar { signInButton } }
        }
        .environment(\.visitorSignUp, VisitorSignUp { resume in
            navigator.resume = resume
            signingIn = true
        })
        .sheet(isPresented: $signingIn) {
            NavigationStack {
                SignInView(inSheet: true)
                    .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Cancel") { signingIn = false }.accessibilityIdentifier("visitor.cancel") } }
            }
        }
    }

    private var signInButton: some ToolbarContent {
        ToolbarItem(placement: .topBarTrailing) {
            if case .qrConnect = path.last ?? link {
                EmptyView()
            } else {
                Button(Labels.shared.authCopy("signInShort", fallback: "Sign in")) {
                    let here = path.last ?? link
                    navigator.resume = Resume(link: here)
                    signingIn = true
                }
                .font(.subheadline)
                .accessibilityIdentifier("visitor.signIn")
            }
        }
    }
}

private struct VisitorDestination: View {
    let link: AppLink
    @Environment(SessionStore.self) private var session

    var body: some View { destination.sagePush() }

    @ViewBuilder private var destination: some View {
        switch link {
        case .provider(let slug, let invite): ProviderScreen(slug: slug, invite: invite, account: nil)
        case .qrConnect(let code): AdultQRConnectScreen(code: code, signedIn: false)
        case .session(let id): SessionScreen(sessionId: id)
        case .sessionFromFind(let id): SessionScreen(sessionId: id, entry: .find)
        case .event(let id, _, let partner): EventScreen(eventId: id, partnerCode: partner)
        case .draw(let eventId, let optionId): DrawScreen(eventId: eventId, optionId: optionId)
        default:
            ContentUnavailableView {
                Label(Labels.shared.authCopy("signInToSee", fallback: "Sign in to see this"), systemImage: "person.crop.circle")
            }
        }
    }
}
