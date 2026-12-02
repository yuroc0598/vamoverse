import SwiftUI
import MetricKit
import VamoKit

extension View {
    func tracked(_ name: String) -> some View {
        accessibilityIdentifier(name).simultaneousGesture(TapGesture().onEnded { Activity.tap(name) })
    }
}

final class CrashReports: NSObject, MXMetricManagerSubscriber, @unchecked Sendable {
    static let shared = CrashReports()

    func start() {
        MXMetricManager.shared.add(self)
    }

    func didReceive(_ payloads: [MXDiagnosticPayload]) {
        for payload in payloads {
            for crash in payload.crashDiagnostics ?? [] {
                var props: [String: String] = ["build": crash.metaData.applicationBuildVersion]
                if let signal = crash.signal { props["signal"] = signal.stringValue }
                if let type = crash.exceptionType { props["exceptionType"] = type.stringValue }
                Activity.crash("app.crash", props: props)
            }
            for hang in payload.hangDiagnostics ?? [] {
                Activity.crash("app.hang", props: ["build": hang.metaData.applicationBuildVersion, "seconds": String(format: "%.1fs", hang.hangDuration.converted(to: .seconds).value)])
            }
        }
    }
}

enum ActivitySetup {
    @MainActor static func start() {
        let version = Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "0"
        Activity.configure(baseURL: AppConfig.baseURL, appVersion: "ios/\(version) (iOS \(UIDevice.current.systemVersion))")
        CrashReports.shared.start()
    }
}
