import argparse
import asyncio

from app.core import db
from app.core.activity.timeline import find_user_id, format_timeline, load_timeline, parse_since


def _asked() -> argparse.Namespace:
    parser = argparse.ArgumentParser(prog="python -m app.timeline", description="What one person did in the app, in order.")
    who = parser.add_mutually_exclusive_group(required=True)
    who.add_argument("--user", help="usr_…, a phone number or @username")
    who.add_argument("--session", help="one session id")
    parser.add_argument("--since", type=parse_since, default="24h", help="how far back, like 30m, 2h or 3d")
    parser.add_argument("--limit", type=int, default=2000)
    parser.add_argument("--tz", help="time zone of the times shown, like America/Los_Angeles")
    return parser.parse_args()


async def main(asked: argparse.Namespace) -> None:
    async with db.opened(1):
        user_id = await find_user_id(db.db, asked.user) if asked.user else None
        if asked.user and user_id is None:
            raise SystemExit(f"No account matches {asked.user}.")
        rows = await load_timeline(db.db, asked.since, asked.limit, user_id=user_id, session_id=asked.session)
        print(format_timeline(rows, time_zone=asked.tz))


if __name__ == "__main__":
    asyncio.run(main(_asked()))
