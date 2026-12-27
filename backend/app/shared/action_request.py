import re
from collections.abc import Mapping
from typing import Any, Literal, TypedDict

ADDRESSES: dict[str, tuple[Literal["POST", "PUT"], str]] = {
    "attendance.everyoneCame": ("POST", "/v1/coach/sessions/{sessionId}/everyone-came"),
    "bookings.acceptInvite": ("POST", "/v1/bookings/{bookingId}/accept-invite"),
    "bookings.admit": ("POST", "/v1/coach/bookings/{bookingId}/admit"),
    "bookings.approve": ("POST", "/v1/coach/bookings/{bookingId}/approve"),
    "bookings.changeMethod": ("PUT", "/v1/bookings/{bookingId}/pay-method"),
    "bookings.changePaid": ("POST", "/v1/coach/bookings/{bookingId}/change-paid"),
    "bookings.checkout": ("POST", "/v1/bookings/{bookingId}/checkout"),
    "bookings.decline": ("POST", "/v1/coach/bookings/{bookingId}/decline"),
    "bookings.declineInvite": ("POST", "/v1/bookings/{bookingId}/decline-invite"),
    "bookings.markNotPaid": ("POST", "/v1/coach/bookings/{bookingId}/mark-not-paid"),
    "bookings.markPaid": ("POST", "/v1/coach/bookings/{bookingId}/mark-paid"),
    "bookings.markSent": ("POST", "/v1/bookings/{bookingId}/mark-sent"),
    "bookings.moveAnswer": ("POST", "/v1/bookings/{bookingId}/answer-move"),
    "bookings.payBalance": ("POST", "/v1/bookings/{bookingId}/pay-balance"),
    "bookings.refundSent": ("POST", "/v1/coach/bookings/{bookingId}/refund-sent"),
    "checkout.letGo": ("POST", "/v1/bookings/{bookingId}/release-checkout"),
    "events.admit": ("POST", "/v1/host/registrations/{registrationId}/admit"),
    "events.changePaid": ("POST", "/v1/host/registrations/{registrationId}/change-paid"),
    "events.checkout": ("POST", "/v1/registrations/{registrationId}/checkout"),
    "events.declineInvite": ("POST", "/v1/registrations/{registrationId}/decline"),
    "events.markNotPaid": ("POST", "/v1/host/registrations/{registrationId}/mark-not-paid"),
    "events.markPaid": ("POST", "/v1/host/registrations/{registrationId}/mark-paid"),
    "events.markSent": ("POST", "/v1/registrations/{registrationId}/mark-sent"),
    "events.payBalance": ("POST", "/v1/registrations/{registrationId}/pay-balance"),
    "events.refundSent": ("POST", "/v1/host/registrations/{registrationId}/refund-sent"),
    "join.accept": ("POST", "/v1/coach/join-requests/{requestId}/accept"),
    "join.decline": ("POST", "/v1/coach/join-requests/{requestId}/decline"),
    "join.waitlisted": ("POST", "/v1/coach/join-requests/{requestId}/add-to-waitlist"),
    "lesson.declined": ("POST", "/v1/coach/lesson-requests/{requestId}/decline"),
    "lesson.removed": ("POST", "/v1/coach/lesson-requests/{requestId}/remove"),
    "lesson.taken_back": ("POST", "/v1/lesson-requests/{requestId}/take-back"),
    "lesson.waitlisted": ("POST", "/v1/coach/lesson-requests/{requestId}/add-to-waitlist"),
    "money.claimAnswer": ("POST", "/v1/coach/money/checks/{checkId}/answer"),
    "money.refundGotIt": ("POST", "/v1/money/refunds/{refundId}/got-it"),
    "money.remind": ("POST", "/v1/coach/money/reminders"),
    "moves.coachAnswer": ("POST", "/v1/coach/move-requests/{changeId}/answer"),
    "moves.okPlayers": ("POST", "/v1/move-requests/{changeId}/ok"),
    "orders.markPaid": ("POST", "/v1/orders/{orderId}/mark-paid"),
    "orders.markSent": ("POST", "/v1/orders/{orderId}/mark-sent"),
    "orders.payByCard": ("POST", "/v1/orders/{orderId}/pay-by-card"),
    "packages.markNotReceived": ("POST", "/v1/coach/package-purchases/{purchaseId}/mark-not-received"),
    "packages.markPaid": ("POST", "/v1/coach/package-purchases/{purchaseId}/mark-paid"),
}
FOR_REGISTRATIONS = {"checkout.letGo": "/v1/registrations/{registrationId}/release-checkout"}
FOR_EVENT_DAYS = {"attendance.everyoneCame": "/v1/host/events/{eventId}/days/{dayId}/everyone-came"}
FOR_CLAIM_BILLS = {"money.claimAnswer": "/v1/coach/money/claim-answers"}


class ActionRequest(TypedDict):
    method: Literal["POST", "PUT"]
    path: str
    body: dict[str, Any]


def action_request(action: str, given: Mapping[str, Any]) -> ActionRequest:
    method, path = ADDRESSES[action]
    if given.get("registrationId") and action in FOR_REGISTRATIONS:
        path = FOR_REGISTRATIONS[action]
    if given.get("eventId") and action in FOR_EVENT_DAYS:
        path = FOR_EVENT_DAYS[action]
    if (given.get("orderId") or given.get("bookingId") or given.get("registrationId")) and action in FOR_CLAIM_BILLS:
        path = FOR_CLAIM_BILLS[action]
    places = set(re.findall(r"\{(\w+)\}", path))
    return {"method": method, "path": path.format_map(given), "body": {name: value for name, value in given.items() if name not in places}}
