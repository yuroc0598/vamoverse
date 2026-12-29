from typing import Any
from uuid import uuid4

import httpx

from app.api.web_session import web_cookie_name
from app.core import db
from app.domains.accounts.service.chat_boundary import chat_boundary_of
from app.domains.accounts.service.sessions import create_session, session_for_token
from app.domains.accounts.types import Actor

HERE = "http://api.test"


async def on_the_phone(person: Actor) -> dict[str, str]:
    session = await create_session(db.db, person["userId"], "app")
    return {"authorization": f"Bearer {session['token']}"}


async def on_the_website(person: Actor) -> dict[str, str]:
    session = await create_session(db.db, person["userId"], "web")
    return {"cookie": f"{web_cookie_name()}={session['token']}", "origin": HERE}


async def on_this_page(person: Actor) -> dict[str, str]:
    signed_in = await on_the_website(person)
    session = await session_for_token(db.db, signed_in["cookie"].split("=", 1)[1])
    assert session
    return {**signed_in, "X-Page-Session": chat_boundary_of(session["id"])}


def refusal(answer: httpx.Response) -> tuple[int, str, Any]:
    error = answer.json()["error"]
    return answer.status_code, error["code"], (error.get("details") or {}).get("reason")


async def delete_account(api: httpx.AsyncClient, phone: dict[str, str]) -> httpx.Response:
    path = "/v1/me/account/delete"
    await api.post(f"{path}/codes", headers={**phone, "Idempotency-Key": uuid4().hex})
    checked = await api.post(f"{path}/codes/verify", headers={**phone, "Idempotency-Key": uuid4().hex}, json={"code": "000000"})
    return await api.post(path, headers={**phone, "Idempotency-Key": uuid4().hex}, json={"confirm": "DELETE", "proof": checked.json().get("proof")})
