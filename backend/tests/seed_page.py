import asyncio
import json
import sys
from typing import Any

from app.core import db, ids
from app.core.db import tx
from app.domains.accounts.family_schemas import OnboardingData
from app.domains.accounts.service.accounts import ensure_actor, load_actor
from app.domains.accounts.service.chat_boundary import chat_boundary_of
from app.domains.accounts.service.guardians import add_junior
from app.domains.accounts.service.onboarding import complete_onboarding
from app.domains.accounts.service.sessions import create_session, session_for_token
from app.domains.bookings.schemas import NewBooking
from app.domains.bookings.service import booking as booking_svc
from app.domains.chat.service.message_details import unread_count
from app.domains.chat.service.updates import post_update
from app.domains.connector.mcp.oauth.users import create_oauth_login_session, ensure_oauth_user, oauth_session_cookie
from app.domains.payments.service.claim_checks import answer_claim_check
from app.domains.schedule.schemas import NewOffering
from app.domains.schedule.service.offering_create import create_offering_flow
from app.domains.settlement.service.settlement import apply_processor_event
from app.domains.students.service.my_coaches import join_coach
from app.migrate import MIGRATIONS, migrate, read_files
from tests.tables import empty_tables


def clean(value: Any) -> Any:
    if isinstance(value, dict):
        return {key: clean(item) for key, item in value.items()}
    if isinstance(value, (list, tuple)):
        return [clean(item) for item in value]
    if isinstance(value, (str, int, float, bool)) or value is None:
        return value
    return str(value)


async def op_migrate(_args: dict[str, Any]) -> Any:

    return await migrate(read_files(MIGRATIONS))


async def op_reset(_args: dict[str, Any]) -> Any:
    await empty_tables()
    return True


async def op_sql(args: dict[str, Any]) -> Any:
    return await db.db.query(args["query"], args.get("params", []))


async def op_ensure_actor(args: dict[str, Any]) -> Any:
    await ensure_actor(db.db, {"id": args["id"], "email": args["email"], "name": args["name"]})
    return await load_actor(db.db, args["id"])


async def op_load_actor(args: dict[str, Any]) -> Any:
    return await load_actor(db.db, args["userId"])


async def op_onboard(args: dict[str, Any]) -> Any:
    actor = await load_actor(db.db, args["userId"])
    assert actor is not None
    return await complete_onboarding(db.db, actor, OnboardingData.model_validate(args["data"]), "127.0.0.1")


async def op_payouts_ready(args: dict[str, Any]) -> Any:
    await db.db.query(
        "UPDATE providers SET charges_enabled = true, stripe_account_id = 'acct_test_' || $1, payouts_enabled = true WHERE id = $1", [args["providerId"]]
    )
    return True


async def op_make_series(args: dict[str, Any]) -> Any:
    made = await create_offering_flow(db.db, args["providerId"], args["userId"], NewOffering.model_validate(args["offering"]))
    offering_id = made["offering"]["id"]
    sessions = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at", [offering_id])
    return {"offering": made["offering"], "sessionIds": [row["id"] for row in sessions]}


async def op_book(args: dict[str, Any]) -> Any:
    actor = await load_actor(db.db, args["userId"])
    assert actor is not None
    return await booking_svc.book(db.db, actor, NewBooking.model_validate(args["booking"]), ids.new_id("ord"))


async def op_pay_checkout(args: dict[str, Any]) -> Any:
    [payment] = await db.db.query("SELECT id, amount_cents, payer_user_id FROM payments WHERE id = $1", [args["paymentId"]])
    return await apply_processor_event(
        db.db,
        f"seed-checkout:{payment['id']}",
        {
            "type": "checkout.completed",
            "paymentId": payment["id"],
            "paymentIntentId": f"pi_seed_{payment['id']}" if payment["amount_cents"] > 0 else None,
            "card": {"id": f"pm_seed_{payment['payer_user_id'][-8:]}4242", "brand": "visa", "last4": "4242"},
        },
        "dev",
    )


async def op_claim_answers(args: dict[str, Any]) -> Any:
    async with tx() as t:
        rows = await t.query("SELECT id FROM claim_checks WHERE provider_id = $1 AND answered_at IS NULL ORDER BY created_at", [args["providerId"]])
        for row in rows:
            await answer_claim_check(t, args["providerId"], row["id"])
        return len(rows)


async def op_add_junior(args: dict[str, Any]) -> Any:
    actor = await load_actor(db.db, args["userId"])
    assert actor is not None
    return await add_junior(db.db, actor, args["data"], "127.0.0.1")


async def op_session(args: dict[str, Any]) -> Any:
    made = await create_session(db.db, args["userId"], args.get("kind", "web"))
    found = await session_for_token(db.db, made["token"])
    assert found is not None
    return {"token": made["token"], "cookieName": "vamo_session", "boundary": chat_boundary_of(found["id"]), "sessionId": found["id"]}


async def op_oauth_login(args: dict[str, Any]) -> Any:
    actor = await load_actor(db.db, args["userId"])
    assert actor is not None
    await ensure_oauth_user(db.db, {"id": actor["userId"], "email": actor["email"], "name": actor["displayName"] or "Test User"})
    made = await create_oauth_login_session(actor["userId"])
    return {"token": made["token"], "cookie": oauth_session_cookie(made["token"]).split(";")[0]}


async def op_unread_count(args: dict[str, Any]) -> Any:
    return await unread_count(db.db, args["userId"])


async def op_settle(args: dict[str, Any]) -> Any:
    return await apply_processor_event(db.db, args["id"], args["event"], "dev")


async def op_new_id(args: dict[str, Any]) -> Any:
    return ids.new_id(args["prefix"])


async def op_post_update(args: dict[str, Any]) -> Any:
    return await post_update(db.db, args["update"])


async def op_join_coach(args: dict[str, Any]) -> Any:
    actor = await load_actor(db.db, args["userId"])
    assert actor is not None
    return await join_coach(db.db, actor, args["code"], args.get("playerId"))


OPS = {
    "migrate": op_migrate,
    "reset": op_reset,
    "sql": op_sql,
    "ensureActor": op_ensure_actor,
    "loadActor": op_load_actor,
    "onboard": op_onboard,
    "payoutsReady": op_payouts_ready,
    "makeSeries": op_make_series,
    "book": op_book,
    "payCheckout": op_pay_checkout,
    "claimAnswers": op_claim_answers,
    "addJunior": op_add_junior,
    "joinCoach": op_join_coach,
    "session": op_session,
    "postUpdate": op_post_update,
    "newId": op_new_id,
    "unreadCount": op_unread_count,
    "settle": op_settle,
    "oauthLogin": op_oauth_login,
}


async def main() -> None:
    async with db.opened(4):
        reader = asyncio.StreamReader()
        await asyncio.get_event_loop().connect_read_pipe(lambda: asyncio.StreamReaderProtocol(reader), sys.stdin.buffer)
        while True:
            line = await reader.readline()
            if not line:
                return
            asked: Any = None
            try:
                asked = json.loads(line)
                data = await OPS[asked["op"]](asked.get("args", {}))
                sys.stdout.write(json.dumps({"id": asked.get("id"), "ok": True, "data": clean(data)}) + "\n")
            except Exception as error:
                sys.stdout.write(
                    json.dumps({"id": asked.get("id") if isinstance(asked, dict) else None, "ok": False, "error": f"{type(error).__name__}: {error}"}) + "\n"
                )
            sys.stdout.flush()


asyncio.run(main())
