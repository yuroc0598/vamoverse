import uuid
from datetime import timedelta

from app.core import clock, db
from app.core.ids import new_id, next_message_id
from app.domains.chat.service.class_mode import ensure_series_chat
from app.domains.chat.service.threads import direct_thread
from tests import world

COLUMNS: dict[str, list[str]] = {}


async def _columns(database: db.Db, table: str) -> list[str]:
    if table not in COLUMNS:
        rows = await database.query(
            "SELECT column_name FROM information_schema.columns WHERE table_schema = 'public' AND table_name = $1 ORDER BY ordinal_position",
            [table],
        )
        COLUMNS[table] = [r["column_name"] for r in rows]
    return COLUMNS[table]


async def bulk(database: db.Db, table: str, rows: list[dict], batch: int = 300) -> None:
    known = set(await _columns(database, table))
    wanted = [name for row in rows for name in row]
    cols = [name for name in dict.fromkeys(wanted) if name in known]
    width = len(cols)
    for at in range(0, len(rows), batch):
        part = rows[at : at + batch]
        values = [row.get(name) for row in part for name in cols]
        marks = ", ".join(f"({', '.join(f'${r * width + c + 1}' for c in range(width))})" for r in range(len(part)))
        await database.query(f"INSERT INTO {table} ({', '.join(cols)}) VALUES {marks}", values)


def _uid() -> str:
    return f"usr_{uuid.uuid4().hex}"


def _pid() -> str:
    return f"ply_{uuid.uuid4().hex}"


async def seed(database: db.Db, batch: int = 0) -> dict:
    coach = await world.coach()
    parent = await world.player("Pat Lee")
    provider = coach["providerId"]
    now = clock.now()

    families = [(f"Family {batch * 1000 + n}", f"+1{600 + batch}02555{n:04d}") for n in range(300)]
    users = [{"id": _uid(), "display_name": name, "phone": phone} for name, phone in families]
    await bulk(database, "users", users)
    players = [{"id": _pid(), "user_id": user["id"], "display_name": user["display_name"]} for user in users]
    await bulk(database, "players", players)
    await bulk(database, "clients", [{"provider_id": provider, "player_id": player["id"], "source": "booking"} for player in players])

    kids = [
        {"id": _pid(), "guardian_user_id": parent["userId"], "display_name": name, "birth_date": (now - timedelta(days=365 * (6 + n))).date()}
        for n, name in enumerate(["Kid A", "Kid B", "Kid C"])
    ]
    await bulk(database, "players", kids)

    offerings = [
        {
            "id": new_id("off"),
            "provider_id": provider,
            "kind": "group",
            "title": f"Clinic {n}",
            "price_cents": 2000,
            "pay_methods": ["cash"],
            "payment_rule": "pay_now",
            "capacity": 8,
            "timezone": "America/Los_Angeles",
            "start_date": (now - timedelta(days=700)).date(),
            "start_time": "18:00",
            "duration_minutes": 60,
        }
        for n in range(4)
    ]
    await bulk(database, "offerings", offerings)

    sessions = []
    for n in range(2000):
        start = now - timedelta(days=365) + timedelta(hours=n * 8.76)
        sessions.append(
            {
                "id": new_id("ses"),
                "offering_id": offerings[n % 4]["id"],
                "provider_id": provider,
                "starts_at": start,
                "ends_at": start + timedelta(hours=1),
                "capacity": 8,
                "price_cents": 2000,
                "status": "completed" if start < now else "scheduled",
            }
        )
    await bulk(database, "sessions", sessions)

    bookings = []
    for n in range(6000):
        session = sessions[(n * 7) % 2000]
        player = players[(n * 13) % 300]
        past = session["starts_at"] < now
        bookings.append(
            {
                "id": new_id("bkg"),
                "session_id": session["id"],
                "offering_id": session["offering_id"],
                "provider_id": provider,
                "player_id": player["id"],
                "player_name": player["display_name"],
                "booked_by_user_id": player["user_id"],
                "status": "cancelled" if n % 10 == 9 else ("attended" if past else "confirmed"),
                "payment_rule": "pay_now",
                "price_cents": 2000,
                "payment_status": "due" if n % 10 == 0 else "paid",
            }
        )
    for n in range(100):
        session = sessions[(n * 37) % 2000]
        bookings.append(
            {
                "id": new_id("bkg"),
                "session_id": session["id"],
                "offering_id": session["offering_id"],
                "provider_id": provider,
                "player_id": kids[n % 3]["id"],
                "player_name": kids[n % 3]["display_name"],
                "booked_by_user_id": parent["userId"],
                "status": "confirmed",
                "payment_rule": "pay_now",
                "price_cents": 2000,
                "payment_status": "paid",
            }
        )
    await bulk(database, "bookings", bookings)
    await database.query(
        "UPDATE bookings b SET status = 'requested', payment_status = 'due' WHERE b.id IN"
        " (SELECT b2.id FROM bookings b2 JOIN sessions s ON s.id = b2.session_id"
        " WHERE b2.provider_id = $1 AND b2.status = 'confirmed' AND s.starts_at > $2 ORDER BY s.starts_at LIMIT 5)",
        [provider, now],
    )

    events = [
        {
            "id": new_id("evt"),
            "creator_provider_id": provider,
            "title": f"Camp {n}",
            "kind": "camp",
            "locationName": "Central Park Courts",
            "status": "published",
            "timezone": "America/Los_Angeles",
            "payment_rule": "pay_now",
            "pay_methods": ["cash"],
        }
        for n in range(40)
    ]
    await bulk(database, "events", events)
    days = []
    for n, event in enumerate(events):
        for d in range(3):
            start = now + timedelta(days=n - 20 + d)
            days.append(
                {
                    "id": new_id("evd"),
                    "event_id": event["id"],
                    "date": start.date(),
                    "starts_at": start,
                    "ends_at": start + timedelta(hours=6),
                    "status": "scheduled",
                }
            )
    await bulk(database, "event_days", days)
    options = []
    for event in events:
        day_ids = [day["id"] for day in days if day["event_id"] == event["id"]]
        options.append({"id": new_id("evo"), "event_id": event["id"], "label": "Full camp", "price_cents": 5000, "day_ids": day_ids})
    await bulk(database, "event_options", options)
    regs = []
    for n in range(2400):
        event = events[n // 60]
        player = players[(n * 7) % 300]
        regs.append(
            {
                "id": new_id("reg"),
                "event_id": event["id"],
                "option_id": options[n // 60]["id"],
                "provider_id": provider,
                "player_id": player["id"],
                "player_name": player["display_name"],
                "booked_by_user_id": player["user_id"],
                "status": "confirmed",
                "payment_rule": "pay_now",
                "price_cents": 5000,
                "payment_status": "paid",
                "photo_consent": True,
            }
        )
    await bulk(database, "event_registrations", regs)
    await bulk(
        database,
        "event_hosts",
        [{"id": new_id("evh"), "event_id": event["id"], "user_id": coach["userId"], "role": "creator", "status": "accepted"} for event in events],
    )
    await bulk(
        database,
        "event_registrations",
        [
            {
                "id": new_id("reg"),
                "event_id": events[n]["id"],
                "option_id": options[n]["id"],
                "provider_id": provider,
                "player_id": kids[n % 3]["id"],
                "player_name": kids[n % 3]["display_name"],
                "booked_by_user_id": parent["userId"],
                "status": "confirmed",
                "payment_rule": "pay_now",
                "price_cents": 5000,
                "payment_status": "paid",
                "photo_consent": True,
            }
            for n in range(6)
        ],
    )

    threads = [await direct_thread(database, provider, user["id"]) for user in users[:200]]
    messages = []
    for at, thread_id in enumerate(threads):
        for m in range(25):
            messages.append(
                {
                    "id": next_message_id(),
                    "conversation_id": thread_id,
                    "sender_user_id": users[at]["id"] if m % 2 else coach["userId"],
                    "body": f"note {m} for chat {at}",
                    "created_at": now - timedelta(days=at % 60, minutes=m),
                }
            )
    await bulk(database, "messages", messages)

    paid = [
        {
            "id": new_id("pay"),
            "provider_id": provider,
            "payer_user_id": players[n % 300]["user_id"],
            "player_id": players[n % 300]["id"],
            "amount_cents": 2000,
            "purpose": "booking",
            "mode": "checkout",
            "processor": "dev",
            "idempotency_key": f"seed-{batch}-{n}",
            "status": "succeeded",
            "created_at": now - timedelta(days=n % 400),
        }
        for n in range(1000)
    ]
    await bulk(database, "payments", paid)
    await bulk(
        database,
        "notifications",
        [
            {
                "id": new_id("ntf"),
                "user_id": coach["userId"] if n % 2 else parent["userId"],
                "kind": "general",
                "title": f"News {n}",
                "body": "hello",
                "email_status": "sent",
                "sms_status": "sent",
                "push_status": "sent",
                "created_at": now - timedelta(hours=n),
            }
            for n in range(60)
        ],
    )
    packages = [{"id": new_id("pkg"), "provider_id": provider, "name": f"Pack {n}", "credits": 10, "price_cents": 15000, "kinds": ["group"]} for n in range(2)]
    await bulk(database, "packages", packages)
    classes = await database.query("SELECT id, provider_id AS \"providerId\", title, audience FROM offerings WHERE kind IN ('group', 'semi_private')")
    async with db.tx() as t:
        for offering in classes:
            await ensure_series_chat(t, offering, stamp=False)
    return {
        "coach": coach,
        "parent": parent,
        "provider": provider,
        "players": players,
        "kids": kids,
        "sessions": sessions,
        "bookings": bookings,
        "threads": threads,
        "events": events,
        "packages": packages,
    }
