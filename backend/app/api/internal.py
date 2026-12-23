from fastapi import APIRouter, Depends, Request, Response
from pydantic import BaseModel, ConfigDict
from pydantic.alias_generators import to_camel

from app.api.http import reply, require_website
from app.api.session import resolve_auth
from app.core import settings
from app.core.db import db
from app.core.errors import fail
from app.domains.connector.service.consent_page import client_names, consent_page
from app.domains.settlement.service.simulator import describe_payment

router = APIRouter(prefix="/api/internal", dependencies=[Depends(require_website)])


class ConsentAsked(BaseModel):
    model_config = ConfigDict(alias_generator=to_camel)

    client_id: str
    oauth_query: str | None = None
    cookie: str = ""


class ClientsAsked(BaseModel):
    ids: list[str]


@router.get("/session")
async def session(request: Request) -> Response:
    return reply({"data": await resolve_auth(request)})


@router.get("/dev/payment/{payment_id}")
async def dev_payment(payment_id: str) -> Response:
    if not settings.dev_payments_enabled():
        raise fail.not_found("Page")
    return reply({"data": await describe_payment(db, payment_id)})


@router.post("/oauth/consent")
async def oauth_consent(request: Request, asked: ConsentAsked) -> Response:
    auth = await resolve_auth(request)
    return reply({"data": await consent_page(db, auth["actor"], asked.client_id, asked.oauth_query, asked.cookie) if auth else None})


@router.post("/oauth/clients")
async def oauth_clients(asked: ClientsAsked) -> Response:
    return reply({"data": await client_names(db, asked.ids)})
