from app.core import settings
from app.domains.connections.service.qr_code import open_adult_qr, seal_adult_qr


def test_qr_round_trip():
    settings.override({"LINK_SECRET": "test-secret-qr-pure"})
    try:
        user_id = "usr_aff683718c0d4c6393c1ac33783bb90e"
        code = seal_adult_qr(user_id)
        assert code is not None and len(code) == 89 and code.startswith("q1_")
        assert open_adult_qr(code) == user_id
        assert seal_adult_qr("nope") is None
        assert open_adult_qr(None) is None
        assert open_adult_qr("") is None
        assert open_adult_qr("usr_x") is None
        tampered = code[:-1] + ("A" if code[-1] != "A" else "B")
        assert open_adult_qr(tampered) is None
    finally:
        settings.override(None)
