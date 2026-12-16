import SwiftUI
import UIKit
import UserNotifications
import VamoKit

@MainActor @Observable
final class PushCenter {
    private(set) var status: UNAuthorizationStatus = .notDetermined

    func refresh() async {
        status = await UNUserNotificationCenter.current().notificationSettings().authorizationStatus
        if status == .authorized || status == .provisional { UIApplication.shared.registerForRemoteNotifications() }
    }

    func requestPermission() async {
        let granted = (try? await UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .badge, .sound])) ?? false
        await refresh()
        if granted { UIApplication.shared.registerForRemoteNotifications() }
    }
}

final class AppDelegate: NSObject, UIApplicationDelegate, UNUserNotificationCenterDelegate {
    @MainActor var session: SessionStore?
    @MainActor var navigator: Navigator?
    @MainActor var pendingLink: AppLink?

    func application(_ application: UIApplication, didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil) -> Bool {
        UNUserNotificationCenter.current().delegate = self
        SelectAllOnFocus.install()
        return true
    }

    func application(_ application: UIApplication, didRegisterForRemoteNotificationsWithDeviceToken deviceToken: Data) {
        let token = deviceTokenHex(deviceToken)
        Task { @MainActor in await session?.registerDevice(token: token) }
    }

    func application(_ application: UIApplication, didFailToRegisterForRemoteNotificationsWithError error: Error) {
    }

    nonisolated func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent notification: UNNotification) async -> UNNotificationPresentationOptions {
        Task { @MainActor in
            await session?.refreshUnread()
            await session?.refreshAccount()
        }
        return [.banner, .list, .sound]
    }

    nonisolated func userNotificationCenter(_ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse) async {
        let link = response.notification.request.content.userInfo["link"] as? String
        await MainActor.run {
            let pending = PushPayload.link(from: link.map { ["link": $0] } ?? [:])
            if let navigator { navigator.pending = pending } else { pendingLink = pending }
        }
    }
}

struct PushPrompt: View {
    var message = "Get a notification when a booking changes or someone messages you."
    @Environment(PushCenter.self) private var push

    var body: some View {
        if push.status == .notDetermined {
            HStack(alignment: .top, spacing: 12) {
                Image(systemName: "bell.badge").font(.title3).foregroundStyle(Color.accentColor)
                VStack(alignment: .leading, spacing: 8) {
                    Text(message).font(.subheadline)
                    Button("Turn on notifications") { Task { await push.requestPermission() } }
                        .buttonStyle(.borderedProminent).controlSize(.small)
                        .accessibilityIdentifier("push.enable")
                }
            }
            .padding(.vertical, 4)
        }
    }
}
