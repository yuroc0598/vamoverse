from app.core.db import Db, maybe_one


def can_take_bookings_sql(pr: str) -> str:
    return (
        f"(({pr}.pay_setup_at IS NOT NULL\n"
        f"  AND ({pr}.venmo_handle IS NOT NULL OR {pr}.zelle_contact IS NOT NULL OR {pr}.zelle_qr IS NOT NULL OR {pr}.takes_cash))\n"
        f"  OR ({pr}.charges_enabled AND {pr}.stripe_account_id IS NOT NULL))"
    )


def offer_sql(pr: str) -> str:
    return (
        f"(({pr}.offers_coaching OR {pr}.offers_hitting)\n"
        f"  AND (NOT {pr}.offers_coaching OR ({pr}.rate_private_cents IS NOT NULL AND {pr}.private_minutes IS NOT NULL))\n"
        f"  AND (NOT {pr}.offers_hitting OR ({pr}.rate_hitting_cents IS NOT NULL AND {pr}.hitting_minutes IS NOT NULL)))"
    )


def hours_sql(pr: str) -> str:
    return f"EXISTS (SELECT 1 FROM provider_hours ph WHERE ph.provider_id = {pr}.id)"


def open_times_sql(pr: str) -> str:
    return f"({offer_sql(pr)} AND {hours_sql(pr)} AND {can_take_bookings_sql(pr)})"


def bookable_listed_sql(pr: str) -> str:
    return f"({pr}.listed AND {can_take_bookings_sql(pr)})"


def listed_session_sql(pr: str, s: str) -> str:
    return f"({pr}.listed AND ({can_take_bookings_sql(pr)} OR {s}.price_cents = 0))"


def find_provider_sql(pr: str, now: str = "now()") -> str:
    return (
        f"({bookable_listed_sql(pr)} AND ({open_times_sql(pr)}\n"
        f"  OR EXISTS (SELECT 1 FROM sessions fs JOIN offerings fo ON fo.id = fs.offering_id WHERE fo.provider_id = {pr}.id AND fo.status = 'active' AND fo.visibility = 'public' AND fs.status = 'scheduled' AND fs.starts_at > {now})\n"
        f"  OR EXISTS (SELECT 1 FROM events fe WHERE fe.creator_provider_id = {pr}.id AND fe.status = 'published' AND EXISTS (SELECT 1 FROM event_days fd WHERE fd.event_id = fe.id AND fd.ends_at > {now}))))"
    )


async def flow_row(db: Db, provider_id: str) -> dict | None:
    return await maybe_one(
        db,
        f"""SELECT pr.slug, pr.offers_coaching AS coaching, {offer_sql("pr")} AS offer, {hours_sql("pr")} AS hours, {can_take_bookings_sql("pr")} AS pay,
       (pr.bio IS NOT NULL OR u.avatar_url IS NOT NULL OR EXISTS (SELECT 1 FROM provider_certifications c WHERE c.provider_id = pr.id)) AS page,
       pr.cancel_window_hours AS "cancelHours"
     FROM providers pr JOIN users u ON u.id = pr.user_id WHERE pr.id = $1""",
        [provider_id],
    )


async def can_take_bookings(db: Db, provider_id: str) -> bool:
    return await maybe_one(db, f"SELECT 1 FROM providers pr WHERE pr.id = $1 AND {can_take_bookings_sql('pr')}", [provider_id]) is not None


async def coach_row(db: Db, provider_id: str) -> dict | None:
    return await maybe_one(
        db,
        """SELECT pr.slug, pr.setup_dismissed_at IS NOT NULL AS dismissed, pr.charges_enabled AND pr.stripe_account_id IS NOT NULL AS card,
       pr.venmo_handle IS NOT NULL AS venmo, (pr.zelle_qr IS NOT NULL OR pr.zelle_contact IS NOT NULL) AS zelle,
       EXISTS (SELECT 1 FROM offerings o WHERE o.provider_id = pr.id) AS offerings,
       EXISTS (SELECT 1 FROM offerings o WHERE o.provider_id = pr.id AND 'cash' = ANY(o.pay_methods)) AS cash,
       EXISTS (SELECT 1 FROM bookings b WHERE b.provider_id = pr.id AND b.status NOT IN ('invited','declined','withdrawn','superseded')) AS booked
     FROM providers pr WHERE pr.id = $1""",
        [provider_id],
    )


async def dismiss(db: Db, provider_id: str) -> None:
    await db.query("UPDATE providers SET setup_dismissed_at = COALESCE(setup_dismissed_at, now()) WHERE id = $1", [provider_id])
