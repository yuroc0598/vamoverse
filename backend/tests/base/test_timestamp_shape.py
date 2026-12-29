from pathlib import Path

BACKEND = Path(__file__).resolve().parents[2]


def test_confirm_repeat_matches_series_siblings_in_pure_sql() -> None:
    engine = (BACKEND / "app" / "domains" / "bookings" / "repo" / "placing.py").read_text()
    assert "b.created_at = (SELECT created_at FROM bookings WHERE id = $3)" in engine
    assert "AND b.created_at = $4" not in engine


def test_undo_check_compares_against_the_stored_snapshot_instant() -> None:
    receipts = (BACKEND / "app" / "domains" / "payments" / "repo" / "receipts.py").read_text()
    assert "SELECT paid_external_at FROM" in receipts
    assert "updated_at > $2" not in receipts
