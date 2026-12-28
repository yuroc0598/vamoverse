from __future__ import annotations

import hashlib
import hmac
from base64 import urlsafe_b64encode
from typing import Any

from app.core import db, settings
from app.domains.chat.service.system import post_system_message
from scripts.seed.shared import call

PRUNE_DIRECT_CONVERSATION = "DELETE FROM conversations WHERE provider_id = $1 AND direct_user_id = $2 AND kind = 'direct'"


def mention_ref(conversation_id: str, sender_user_id: str, target_user_id: str) -> str:
    digest = hmac.new(
        settings.secret("LINK_SECRET").encode(), f"chat-mention:v1:{conversation_id}:{sender_user_id}:{target_user_id}".encode(), hashlib.sha256
    ).digest()
    return urlsafe_b64encode(digest).decode()[:22]


async def seed_chats(state: dict[str, Any]) -> None:
    alex, maya, sarah = (state[key] for key in ("alex", "maya", "sarah"))
    clinic_session, camp, cardio, match_play = (state[key] for key in ("clinic_session", "camp", "cardio", "match_play"))
    cardio_session, match_session, olivia, olivia_booked = (state[key] for key in ("cardio_session", "match_session", "olivia", "olivia_booked"))
    thread = await call(maya, "startThread", {"providerId": alex["providerId"]})
    await call(maya, "sendMessage", {"threadId": thread["threadId"], "body": "Hi Alex! Could we work on my second serve at the clinic this week?"})
    await call(alex, "sendMessage", {"threadId": thread["threadId"], "body": "Absolutely. Bring a basket of balls and we’ll start with the toss."})
    clinic_thread = await call(alex, "startThread", {"sessionId": clinic_session["id"]})
    clinic_ref = mention_ref(clinic_thread["threadId"], maya["userId"], sarah["userId"])
    clinic_body = "Sarah, are you coming to clinic? @member"
    clinic_at = clinic_body.index("@member")
    await call(
        maya,
        "sendMessage",
        {
            "threadId": clinic_thread["threadId"],
            "body": clinic_body,
            "mentions": [clinic_ref],
            "mentionSpans": [{"ref": clinic_ref, "start": clinic_at, "end": clinic_at + 7}],
        },
    )
    camp_thread = await call(alex, "startThread", {"eventId": camp["event"]["id"]})
    await call(alex, "sendMessage", {"threadId": camp_thread["threadId"], "body": "Welcome to camp! Courts 1–4, bring water and a hat."})
    leo_signup = next(r for r in (await call(alex, "listEventRegistrations", {"eventId": camp["event"]["id"]}))["items"] if r["playerName"] == "Leo Kim")
    family_thread = await call(alex, "startThread", {"registrationId": leo_signup["registrationId"]})
    await call(alex, "sendMessage", {"threadId": family_thread["threadId"], "body": "Leo can bring his own racquet on Friday for the tournament."})
    await db.db.query(PRUNE_DIRECT_CONVERSATION, [alex["providerId"], olivia["userId"]])
    await post_system_message(db.db, {"kind": "booked", "bookingIds": [olivia_booked["booking"]["id"]]})
    for _offering_id, session_id in [(cardio["offering"]["id"], cardio_session["id"]), (match_play["offering"]["id"], match_session["id"])]:
        group_thread = await call(alex, "startThread", {"sessionId": session_id})
        for player in [maya, sarah]:
            await call(player, "setThreadShowName", {"threadId": group_thread["threadId"], "show": True})
