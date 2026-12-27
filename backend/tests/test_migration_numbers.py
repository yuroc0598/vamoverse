from pathlib import Path

MIGRATIONS = Path(__file__).resolve().parent.parent.parent / "db" / "migrations"

PINNED = {
    "0212": "0212_session_level_age.sql",
    "0215": "0215_camp_two_sessions_per_date.sql",
    "0220": "0220_cancel_reported.sql",
}

ALLOWED_TWICE = {
    "0155": {"0155_message_kinds.sql", "0155_per_date_chats.sql"},
    "0158": {"0158_move_decline.sql", "0158_thread_removed_dates.sql"},
}


def test_migration_numbers_start_only_once() -> None:
    by_number: dict[str, list[str]] = {}
    for path in sorted(MIGRATIONS.glob("*.sql")):
        by_number.setdefault(path.name.split("_")[0], []).append(path.name)
    dupes = {number: names for number, names in by_number.items() if len(names) > 1 and set(names) != ALLOWED_TWICE.get(number)}
    assert not dupes


def test_published_migrations_keep_their_names() -> None:
    have = {path.name.split("_")[0]: path.name for path in MIGRATIONS.glob("*.sql")}
    assert [have[number] for number in sorted(PINNED)] == [PINNED[number] for number in sorted(PINNED)]
