import Foundation

public enum EventDetailsFlag {
    public static var enabled: Bool {
#if VAMO_EVENT_DETAILS
        return true
#else
        return false
#endif
    }
}
