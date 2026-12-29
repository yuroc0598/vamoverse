import httpx
import pytest

from app.core import db
from app.core.errors import AppError
from app.domains.coaches.repo import profile as profile_repo
from app.domains.coaches.service import mypage, profile, setup
from app.domains.connections.service import connections
from app.domains.find.service import fit
from app.domains.find.service.player_visibility import adult_visible_users, email_of, phone_invite_allowed, phone_of
from tests.stories.test_connection_requests import findable


async def test_missing_coach_rows_are_not_found(database: db.Db) -> None:
    for call in (
        mypage.get_my_page_visibility(db.db, "pro_missing"),
        mypage.update_my_page_visibility(db.db, "pro_missing", {}),
        mypage.hide_my_page_session(db.db, "pro_missing", "ses_missing"),
        mypage.unhide_my_page_offering(db.db, "pro_missing", "off_missing"),
        mypage.hide_my_page_event(db.db, "pro_missing", "evt_missing"),
        setup.setup_flow(db.db, "pro_missing"),
        setup.coach_setup(db.db, "pro_missing"),
        profile.provider_time_zone(db.db, "pro_missing"),
        profile.require_provider(db.db, "pro_missing"),
    ):
        with pytest.raises(AppError):
            await call
    assert await profile_repo.get_timezone(db.db, "pro_missing") is None
    assert await profile_repo.display_name(db.db, "pro_missing") is None
    assert await profile_repo.public_row(db.db, "no-such-coach") is None


async def test_connect_with_self_creates_nothing(database: db.Db) -> None:
    assert await connections._connect(db.db, "usr_self", "usr_self", "request") == {"created": False}
    assert await connections.is_connected(db.db, "usr_self", "usr_self") is True
    await connections.connect_client(db.db, "pro_missing", "ply_missing", "join")
    assert await connections.connection_states(db.db, "usr_self", []) == {}

    assert await phone_invite_allowed(db.db, "usr_self", "pro_missing", None) is True


def test_find_pure_helpers() -> None:
    assert fit.time_of_day(9) == "morning"
    assert fit.time_of_day(14) == "afternoon"
    assert fit.time_of_day(20) == "evening"
    assert email_of("not-an-email") is None
    assert email_of("Adult@Example.com ") == "adult@example.com"
    assert phone_of("abc") is None
    assert phone_of("call 12") is None
    assert phone_of("555013447155") is None


async def test_adult_visible_users_empty_is_empty(database: db.Db) -> None:
    assert await adult_visible_users(db.db, "usr_missing", False, []) == set()


async def test_connection_states_prefers_connected_over_a_declined_request(api: httpx.AsyncClient, database: db.Db) -> None:

    (maya, _), (dana, _) = await findable(api, "Maya States"), await findable(api, "Dana States")
    first, second = sorted([maya["userId"], dana["userId"]])
    await db.db.query("INSERT INTO connections (user_a, user_b, source) VALUES ($1, $2, 'request')", [first, second])
    await db.db.query(
        "INSERT INTO connection_requests (id, from_user_id, to_user_id, status, decided_at) VALUES ($1, $2, $3, 'declined', now())",
        ["req_states_probe", maya["userId"], dana["userId"]],
    )
    assert await connections.connection_states(db.db, maya["userId"], [dana["userId"]]) == {dana["userId"]: "connected"}
