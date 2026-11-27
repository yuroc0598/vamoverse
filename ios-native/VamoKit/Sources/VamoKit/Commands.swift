extension Command where Input == NoInput, Output == Account? {
    public static var accountMe: Self { .init("account.me") }
}

extension Command where Input == NotificationsInput, Output == NotificationsPage {
    public static var notificationsList: Self { .init("notifications.list") }
}
