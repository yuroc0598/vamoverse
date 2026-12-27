import Foundation
import VamoKit

/// After a card page ends (paid or X), read the booking until the server stops
/// saying pending, then hand over — the opened page shows paid, never a second Pay.
/// BookingScreen's own refetch stays as the second net.
@MainActor
func refetchBookingUntilSettled(bookingId: String, session: SessionStore, navigator: Navigator, reload: @MainActor () async -> Void) async {
    let viewer = checkoutScope(session)
    let owner = navigator.beginReturnRefresh(bookingId: bookingId, viewer: viewer)
    defer { navigator.endReturnRefresh(owner) }
    await reload()
    _ = await CheckoutPoll.untilSettled(fetch: {
        let fresh: BookingDetail? = try? await session.api.run(.getBooking, PaidReadback.input(bookingId: bookingId))
        guard let fresh else { return .pending }
        return PaidReadback.state(fresh)
    }, sleep: {
        try? await Task.sleep(for: .seconds(2))
    })
    await reload()
}
