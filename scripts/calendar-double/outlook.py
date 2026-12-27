import time


def error(code, name, message):
    return code, {"error": {"code": name, "message": message}}


def need_auth(world, headers):
    if not world.bearer_ok("outlook", headers):
        return error(401, "InvalidAuthenticationToken", "Access token is empty or invalid.")
    return None


def token(world, form):
    grant = form.get("grant_type", "")
    if grant == "authorization_code":
        entry = world.take_code("outlook", form.get("code", ""), form.get("redirect_uri", ""))
        if not entry:
            return 400, {"error": "invalid_grant", "error_description": "Bad code."}
        world.burn_code("outlook", form.get("code", ""))
        access, refresh = world.mint_tokens("outlook", entry["granted"])
        return 200, {
            "token_type": "Bearer",
            "expires_in": 3600,
            "access_token": access,
            "refresh_token": refresh,
            "scope": " ".join(entry["granted"]),
        }
    if grant == "refresh_token":
        granted = world.refresh_ok("outlook", form.get("refresh_token", ""))
        if granted is None:
            return 400, {"error": "invalid_grant", "error_description": "Token revoked or expired."}
        return 200, {
            "token_type": "Bearer",
            "expires_in": 3600,
            "access_token": world.mint_access("outlook", granted),
            "scope": " ".join(granted),
        }
    return 400, {"error": "unsupported_grant_type", "error_description": "Only code and refresh_token."}


def stamp():
    return time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())


def shape(event_id, body, now):
    return {
        "id": event_id,
        "subject": body.get("subject", ""),
        "body": body.get("body", {"contentType": "text", "content": ""}),
        "start": body.get("start", {}),
        "end": body.get("end", {}),
        "location": body.get("location", {}),
        "isCancelled": False,
        "transactionId": body.get("transactionId", ""),
        "createdDateTime": now,
        "lastModifiedDateTime": now,
    }


def find(world, event_id):
    with world.lock:
        for ref, events in world.providers["outlook"]["events"].items():
            if event_id in events:
                return ref, events[event_id]
    return None, None


def calendars(world):
    value = [
        {"id": c["id"], "name": c["name"], "isDefaultCalendar": c["isDefaultCalendar"], "canEdit": c["canEdit"]}
        for c in world.calendars("outlook")
    ]
    return 200, {"value": value}


def one_calendar(world, ref):
    for c in world.calendars("outlook"):
        if c["id"] == ref:
            return 200, {"id": c["id"], "name": c["name"], "isDefaultCalendar": c["isDefaultCalendar"], "canEdit": c["canEdit"]}
    return error(404, "ErrorItemNotFound", "The calendar is gone.")


def api(world, method, parts, query, body, headers):
    denied = need_auth(world, headers)
    if denied:
        return denied
    if parts == ["me", "calendars"] and method == "GET":
        return calendars(world)
    if len(parts) == 3 and parts[:2] == ["me", "calendars"] and method == "GET":
        return one_calendar(world, parts[2])
    if len(parts) == 4 and parts[:2] == ["me", "calendars"] and parts[3] == "events":
        ref = parts[2]
        if world.writable("outlook", ref) is None:
            return error(404, "ErrorItemNotFound", "The calendar is gone.")
        with world.lock:
            events = world.providers["outlook"]["events"].setdefault(ref, {})
        if method == "GET":
            return 200, {"value": [dict(events[k]) for k in sorted(events)]}
        if method == "POST":
            if world.writable("outlook", ref) is False:
                return error(403, "ErrorAccessDenied", "The user cannot write to this calendar.")
            with world.lock:
                wanted = (body or {}).get("transactionId", "")
                if wanted:
                    for key, current in events.items():
                        if current.get("transactionId") == wanted:
                            return 409, {
                                "error": {
                                    "code": "ErrorDuplicateTransactionId",
                                    "message": "An event with this transactionId already exists.",
                                    "existingId": key,
                                }
                            }
                event_id = world.next_id("EVT-")
                events[event_id] = shape(event_id, body or {}, stamp())
                return 201, dict(events[event_id])
    if len(parts) == 5 and parts[:2] == ["me", "calendars"] and parts[3] == "events":
        ref, event_id = parts[2], parts[4]
        with world.lock:
            events = world.providers["outlook"]["events"].setdefault(ref, {})
            current = events.get(event_id)
        if current is None:
            return error(404, "ErrorItemNotFound", "The event is gone.")
        if method == "GET":
            return 200, dict(current)
        if method == "PATCH":
            if world.writable("outlook", ref) is False:
                return error(403, "ErrorAccessDenied", "The user cannot write to this calendar.")
            with world.lock:
                for key in ("subject", "body", "start", "end", "location"):
                    if key in (body or {}):
                        current[key] = body[key]
                current["lastModifiedDateTime"] = stamp()
                return 200, dict(current)
        if method == "DELETE":
            with world.lock:
                del events[event_id]
            return 204, None
    if len(parts) == 3 and parts[:2] == ["me", "events"]:
        ref, current = find(world, parts[2])
        if current is None:
            return error(404, "ErrorItemNotFound", "The event is gone.")
        if method == "GET":
            return 200, dict(current)
        if method == "PATCH":
            with world.lock:
                for key in ("subject", "body", "start", "end", "location"):
                    if key in (body or {}):
                        current[key] = body[key]
                current["lastModifiedDateTime"] = stamp()
                return 200, dict(current)
        if method == "DELETE":
            with world.lock:
                world.providers["outlook"]["events"][ref].pop(parts[2], None)
            return 204, None
    return error(404, "ErrorInvalidRequest", "Unknown path.")
