from typing import Any

import httpx

from app.api.web_session import web_cookie_name
from app.core import db
from app.domains.accounts.service.sessions import create_session
from app.domains.accounts.types import Actor

HERE = "http://api.test"


async def on_the_phone(person: Actor) -> dict[str, str]:
    session = await create_session(db.db, person["userId"], "app")
    return {"authorization": f"Bearer {session['token']}"}


async def on_the_website(person: Actor) -> dict[str, str]:
    session = await create_session(db.db, person["userId"], "web")
    return {"cookie": f"{web_cookie_name()}={session['token']}", "origin": HERE}


def refusal(answer: httpx.Response) -> tuple[int, str, Any]:
    error = answer.json()["error"]
    return answer.status_code, error["code"], (error.get("details") or {}).get("reason")
