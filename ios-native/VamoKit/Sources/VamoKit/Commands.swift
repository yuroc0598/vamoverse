extension Call where Input == NoInput, Output == Account? { public static var getSignedIn: Self { .init(.getSignedIn) } }

extension Call where Input == NotificationsInput, Output == NotificationsPage { public static var listNotifications: Self { .init(.listNotifications) } }
