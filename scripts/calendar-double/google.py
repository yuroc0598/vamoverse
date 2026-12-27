import json
import time


def error(code, message, reason):
    return code, {"error": {"code": code, "message": message, "errors": [{"domain": "global", "reason": reason, "message": message}]}}


def need_auth(world, provider, headers):
    if not world.bearer_ok(provider, headers):
        return error(401, "Request had invalid authentication credentials.", "unauthorized")
    return None


def token(world, form):
    grant = form.get("grant_type", "")
    if grant == "authorization_code":
        entry = world.take_code("google", form.get("code", ""), form.get("redirect_uri", ""))
        if not entry:
            return 400, {"error": "invalid_grant", "error_description": "Bad code."}
        if entry["challenge"] and not pkce_ok(entry, form.get("code_verifier", "")):
            return 400, {"error": "invalid_grant", "error_description": "PKCE failed."}
        world.burn_code("google", form.get("code", ""))
        access, refresh = world.mint_tokens("google", entry["granted"])
        return 200, {
            "access_token": access,
            "expires_in": 3600,
            "refresh_token": refresh,
            "scope": " ".join(entry["granted"]),
            "token_type": "Bearer",
        }
    if grant == "refresh_token":
        granted = world.refresh_ok("google", form.get("refresh_token", ""))
        if granted is None:
            return 400, {"error": "invalid_grant", "error_description": "Token revoked or expired."}
        return 200, {
            "access_token": world.mint_access("google", granted),
            "expires_in": 3600,
            "scope": " ".join(granted),
            "token_type": "Bearer",
        }
    return 400, {"error": "unsupported_grant_type", "error_description": "Only code and refresh_token."}


def pkce_ok(entry, verifier):
    import base64
    import hashlib

    if not verifier:
        return False
    if entry["method"] == "plain":
        return verifier == entry["challenge"]
    digest = hashlib.sha256(verifier.encode()).digest()
    return base64.urlsafe_b64encode(digest).rstrip(b"=").decode() == entry["challenge"]


def revoke(world, query, form):
    token = query.get("token", "") or form.get("token", "")
    world.revoke_token("google", token)
    return 200, {}


def calendar_list(world):
    items = []
    for c in world.calendars("google"):
        items.append(
            {
                "kind": "calendar#calendarListEntry",
                "id": c["id"],
                "summary": c["summary"],
                "accessRole": c["accessRole"],
                **({"primary": True} if c.get("primary") else {}),
            }
        )
    return 200, {"kind": "calendar#calendarList", "items": items}


def one_calendar(world, ref):
    for c in world.calendars("google"):
        if c["id"] == ref:
            body = {"kind": "calendar#calendarListEntry", "id": c["id"], "summary": c["summary"], "accessRole": c["accessRole"]}
            if c.get("primary"):
                body["primary"] = True
            return 200, body
    return error(404, "Not Found", "notFound")


def shape(event_id, body, now):
    return {
        "kind": "calendar#event",
        "id": event_id,
        "status": "confirmed",
        "summary": body.get("summary", ""),
        "description": body.get("description", ""),
        "location": body.get("location", ""),
        "start": body.get("start", {}),
        "end": body.get("end", {}),
        "created": now,
        "updated": now,
    }


def stamp():
    return time.strftime("%Y-%m-%dT%H:%M:%S.000Z", time.gmtime())


def api(world, method, parts, query, body, headers):
    denied = need_auth(world, "google", headers)
    if denied:
        return denied
    if parts == ["users", "me", "calendarList"] and method == "GET":
        return calendar_list(world)
    if len(parts) == 2 and parts[0] == "calendars" and method == "GET":
        return one_calendar(world, parts[1])
    if len(parts) == 3 and parts[0] == "calendars" and parts[2] == "events":
        ref = parts[1]
        if world.writable("google", ref) is None:
            return error(404, "Not Found", "notFound")
        with world.lock:
            events = world.providers["google"]["events"].setdefault(ref, {})
        if method == "GET":
            return 200, {"kind": "calendar#events", "items": [dict(events[k]) for k in sorted(events)]}
        if method == "POST":
            if world.writable("google", ref) is False:
                return error(403, "The user cannot write to this calendar.", "forbiddenForCalendar")
            wanted = (body or {}).get("id", "")
            with world.lock:
                if wanted and wanted in events:
                    return error(409, "The requested identifier already exists.", "duplicate")
                event_id = wanted or world.next_id("g")
                events[event_id] = shape(event_id, body or {}, stamp())
                return 200, dict(events[event_id])
    if len(parts) == 4 and parts[0] == "calendars" and parts[2] == "events":
        ref, event_id = parts[1], parts[3]
        if world.writable("google", ref) is None:
            return error(404, "Not Found", "notFound")
        with world.lock:
            events = world.providers["google"]["events"].setdefault(ref, {})
        if method == "GET":
            return (200, dict(events[event_id])) if event_id in events else error(404, "Not Found", "notFound")
        if method in ("PUT", "PATCH"):
            if event_id not in events:
                return error(404, "Not Found", "notFound")
            if world.writable("google", ref) is False:
                return error(403, "The user cannot write to this calendar.", "forbiddenForCalendar")
            with world.lock:
                current = events[event_id]
                if method == "PUT":
                    events[event_id] = shape(event_id, body or {}, stamp())
                    events[event_id]["created"] = current["created"]
                else:
                    for key in ("summary", "description", "location", "start", "end"):
                        if key in (body or {}):
                            current[key] = body[key]
                    current["updated"] = stamp()
                return 200, dict(events[event_id])
        if method == "DELETE":
            with world.lock:
                if event_id not in events:
                    return error(404, "Not Found", "notFound")
                del events[event_id]
            return 204, None
    return error(404, "Not Found", "notFound")
