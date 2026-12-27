from typing import Any

from app.commands.registry import Context, command
from app.core import clock
from app.domains.find.inputs import FindInput, FindSearchInput, PlayerById, PlayersSearch, ProviderSlug
from app.domains.find.schemas import FindQuery
from app.domains.find.service import discovery, find, find_page, players
from app.domains.students.service.client_context import coach_client_context


@command(
    "players.search",
    access="user",
    mutates=False,
    summary="Find’s Players switch: search adults by name or @username (a query starting with @ matches usernames that start with it), or by a full phone number (exact match on a verified number only). An empty query is the default list. Results are near you first: your city, then other cities by distance between city centers, then the rest by name; with no city of yours, by name. Lists coaches, paid hitting partners and players (role says which); never kids. A coach also gets the kids of their active clients (name and age only), never other parents’ kids. Follows each person’s Who can find me: everyone (the default), connections (only people they’re connected to) or none; blocks either way leave people out. The lesson For list is messages.contacts (your connections, whatever their setting). phone is your query as a phone number when it reads as one (for inviting by phone when nobody matches). At most 20 results; 30 searches a minute. Each result flags isStudent when the person has an active lesson relationship with you. For a coach, a query that reads as a phone prefix (3 or more digits) also matches stored numbers containing those digits, only among the people they coach; everyone else matches a phone only in full on a verified number. Names still match. Optional filters, applied before the limit: role (coach, hitter, player; a dual-role adult matches both), level (low: NTRP 3.5 or lower, high: NTRP 4.0 or higher; only the NTRP on the profile counts, never inferred), area (the exact city), nearMiles (a radius from your own city, only when your city has real distance data; then the reply carries nearApplied and nearCity, and without it no Near heading is true), limit (up to 50) and adultOnly (no kids field content).",
)
async def search(ctx: Context, data: PlayersSearch) -> Any:
    options = data.plain()
    query = options.pop("query")
    found = await players.search_players(ctx.db, ctx.me, query, options)
    out: dict[str, Any] = {"results": found["results"], "phone": found["phone"]}
    if "nearApplied" in found:
        out["nearApplied"] = found["nearApplied"]
        out["nearCity"] = found["nearCity"]
    return out


@command(
    "players.profile",
    access="user",
    mutates=False,
    summary="The adult profile a Find → Players row opens (the target kind adult; providers keep their own /p page): name, @username, photo, role, city, their About me intro (aboutMe, null when empty), rating text, your connection state (connected, sent, received or none) and your connection state. Display fields only: no player id, kids, family, contact details or notes. Rechecked on every open: the person must still be an adult you can see (not deleted, not blocked either way, their Who can find me setting, and the same adults a non-coach can find), otherwise it is not found. Reads only; 120 a minute.",
)
async def profile(ctx: Context, data: PlayerById) -> Any:
    return await players.player_profile(ctx.db, ctx.me, data.user_id)


@command(
    "players.clientContext",
    access="provider",
    mutates=False,
    assistant=False,
    summary="For a coach looking at an adult’s profile (the one players.profile returns): whether that adult is one of your active clients, and if so their playerId (what messages.start and invites.targets take) and your own prepaid summary for them (the same prepaid clients.get returns, or null when nothing is usable). The answer is only { client: null } or { client: { playerId, prepaid } }: never a name, notes, owed amount, payer, guardian or child. A parent whose children are your clients, an archived or removed client, and anyone who is not your client get { client: null }. A person you cannot see (deleted, not an adult, blocked either way, or their Who can find me setting) is not found, exactly as players.profile. Messaging and inviting still check their own rules when you use them. Reads only; 120 a minute.",
)
async def client_context(ctx: Context, data: PlayerById) -> Any:
    return await coach_client_context(ctx.db, ctx.me, data.user_id)


@command(
    "find.search",
    access="public",
    mutates=False,
    summary="Find: your coaches, people (coaches and paid hitting partners) and sessions or camps, filtered by what (private, group, paid hitting, camp, tournament; a legacy two-to-four player lesson counts as group), who it’s for (you or a kid), level (on by default: only what fits that player’s rating; off: everything, marked when the coach will need to OK it), day, time of day, a maximum price and a search box (name, club or area). Soonest open time first. Every card carries its type (lessonKind, typeText), exact start and end with the slot’s own timezone, capacity and spots left, availability (open, or waitlist only when that target takes a waitlist), weekly and recurrence, camp dayCount, the price as a number, the coach’s photo (or none) and its target. An empty what includes real published private and paid-hitting sessions. audience (adults or kids) filters independently of forPlayerId, which is one of your managed players, null for no selected player, or absent for your own fit. Hard eligibility is never bypassed; closed, cancelled, blocked and deleted-account items are left out. Optional inclusive local date and start-minute ranges require both bounds and are ANDed with the legacy filters. A camp or tournament matches on any scheduled local date, but only its first scheduled day’s start minute. Price bounds are inclusive; events use their from-price. The session window is 14 days by default, extends through the requested local end date, and never goes beyond 90 days.",
)
async def search_find(ctx: Context, data: FindSearchInput) -> Any:
    found = await find.find_search(ctx.db, ctx.actor, FindQuery.model_validate(data.model_dump(exclude_unset=True)))
    return {key: value for key, value in found.items() if key != "nextCursor"}


@command(
    "find.page",
    access="public",
    mutates=False,
    summary="A coach or paid hitting partner’s page: profile, where they teach, prices, a 14-day strip of open times (each with Book), weekly groups, camps, lesson packs, and Ask a question.",
)
async def page(ctx: Context, data: ProviderSlug) -> Any:
    return await find_page.find_page(ctx.db, ctx.actor, data.slug, clock.fixture_business_now())


@command(
    "find.providers",
    access="public",
    mutates=False,
    summary="Find coaches and paid hitting partners (optionally by type, area, or name), soonest availability first.",
)
async def providers(ctx: Context, data: FindInput) -> Any:
    return await discovery.find_providers(ctx.db, data.type, data.area, data.query, ctx.actor["userId"] if ctx.actor else None)


@command(
    "find.sessions",
    access="public",
    mutates=False,
    summary="Find open group clinics in the next two weeks (optionally by area or keyword).",
)
async def sessions(ctx: Context, data: FindInput) -> Any:
    return await discovery.find_sessions(ctx.db, data.type, data.area, data.query, ctx.actor["userId"] if ctx.actor else None)
