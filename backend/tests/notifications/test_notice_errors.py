from app.domains.notifications.service.phone_change_notices import safe_provider_error


def test_twilio_status_keeps_class_and_code_only() -> None:
    assert safe_provider_error(RuntimeError('Twilio 400: {"to":"+14155550142"}')) == "twilio_400"
    assert safe_provider_error(RuntimeError("Twilio 500")) == "twilio_500"


def test_unknown_shapes_reduce_to_the_class_name() -> None:
    assert safe_provider_error(RuntimeError("provider down")) == "provider_error_RuntimeError"
    assert safe_provider_error(ValueError("bad 1234567 number +14155550142")) == "provider_error_ValueError"
