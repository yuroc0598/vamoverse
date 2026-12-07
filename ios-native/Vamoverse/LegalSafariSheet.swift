import SafariServices
import SwiftUI

/// The system browser sheet for one Terms or Privacy document. The system Done control dismisses the sheet and the
/// presenting Terms & privacy hub is left exactly as it was. No account state, tab or route changes.
struct LegalSafariSheet: UIViewControllerRepresentable {
    let url: URL
    let onDone: @MainActor () -> Void

    func makeCoordinator() -> Coordinator { Coordinator(onDone: onDone) }

    func makeUIViewController(context: Context) -> SFSafariViewController {
        let configuration = SFSafariViewController.Configuration()
        configuration.entersReaderIfAvailable = false
        let controller = SFSafariViewController(url: url, configuration: configuration)
        controller.dismissButtonStyle = .done
        controller.delegate = context.coordinator
        return controller
    }

    func updateUIViewController(_ controller: SFSafariViewController, context: Context) {}

    /// Deliberately not `@MainActor`: Swift 6 rejects an isolated conformance to `SFSafariViewControllerDelegate`. The delegate
    /// method hands the local `@MainActor` closure to a main-actor task, so `onDone` always runs on the main actor.
    final class Coordinator: NSObject, SFSafariViewControllerDelegate {
        private let onDone: @MainActor () -> Void

        init(onDone: @escaping @MainActor () -> Void) { self.onDone = onDone }

        func safariViewControllerDidFinish(_ controller: SFSafariViewController) {
            let done = onDone
            Task { @MainActor in done() }
        }
    }
}
