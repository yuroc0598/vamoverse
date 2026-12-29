import httpx
import pytest

from app.core import db
from app.main import app
from tests import world


async def test_registration_calendar_is_signed_and_personal(database: db.Db, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("VAMO_DEV_KEY", "test")
    coach, player = await world.coach(), await world.player()
    placed = await world.registered(player, await world.camp(coach))
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as api:
        assert (await api.get(f"/api/registrations/{placed['registration']['id']}/calendar")).status_code == 401
        login = await api.post("/api/auth/dev", headers={"X-Vamo-Dev-Key": "test"}, json={"email": player["email"], "verify": False})
        invite = await api.get(f"/api/registrations/{placed['registration']['id']}/calendar", headers={"cookie": login.headers["set-cookie"].split(";")[0]})
    assert invite.status_code == 200
    assert "text/calendar" in invite.headers["content-type"]
    assert f"vamoverse-{placed['registration']['id'][-8:]}.ics" in invite.headers["content-disposition"]
    assert "BEGIN:VCALENDAR" in invite.text
