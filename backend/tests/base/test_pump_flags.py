from app.api.deps import QUEUES_NOTHING
from tests.operations import all_routes


def _quiets(name: str) -> bool:
    return any(part is QUEUES_NOTHING for part in all_routes()[name].dependencies)


def test_delivery_pump_is_off_for_start_and_resend_and_on_for_verify() -> None:
    assert _quiets("startPhoneChange") is True
    assert _quiets("resendPhoneChangeCode") is True
    assert _quiets("finishPhoneChange") is False
