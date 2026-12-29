from app.domains.payments.service.message_ref import check_message_ref, issue_message_ref


def test_message_ref_round_trip() -> None:
    claim = {"viewer": "usr_1", "rowId": "row_1", "before": None, "timezone": "America/Los_Angeles"}
    ref = issue_message_ref(claim, now=1_000_000)
    checked = check_message_ref(ref, "usr_1", now=1_000_000)
    assert checked == {"kind": "ok", "claim": claim}
    assert check_message_ref(ref, "usr_2", now=1_000_000) == {"kind": "invalid"}
    assert check_message_ref(ref, "usr_1", now=1_000_000 + 20 * 60_000 + 1) == {"kind": "expired"}
    assert check_message_ref(ref + "x", "usr_1", now=1_000_000) == {"kind": "invalid"}
    assert check_message_ref("garbage", "usr_1", now=1_000_000) == {"kind": "invalid"}
    assert check_message_ref("", "usr_1", now=1_000_000) == {"kind": "invalid"}
