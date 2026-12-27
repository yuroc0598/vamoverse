import html
import time


FRIENDLY = {
    "https://www.googleapis.com/auth/calendar.readonly": "See your calendars",
    "https://www.googleapis.com/auth/calendar.calendarlist.readonly": "See your calendar list",
    "https://www.googleapis.com/auth/calendar.events": "Add and change events",
    "https://www.googleapis.com/auth/calendar.events.owned": "Add and change events on calendars you own",
    "https://www.googleapis.com/auth/calendar.events.readonly": "See events",
    "https://www.googleapis.com/auth/calendar": "See, add and change all calendars",
    "Calendars.Read": "See your calendars",
    "Calendars.ReadWrite": "Add and change events",
    "offline_access": "Stay connected when you are away",
    "openid": "Know who you are",
    "profile": "See your profile",
    "email": "See your email address",
}


def label(scope):
    return FRIENDLY.get(scope, scope)


def consent(provider, title, query, scopes):
    rows = "".join(
        f'<label><input type="checkbox" name="scope" value="{html.escape(s)}" checked> {html.escape(label(s))}<br><small>{html.escape(s)}</small></label><br><br>'
        for s in scopes
    )
    hidden = "".join(f'<input type="hidden" name="{html.escape(k)}" value="{html.escape(v)}">' for k, v in query.items())
    return (
        "<!doctype html><html><head><meta charset=utf-8><title>"
        + html.escape(title)
        + "</title></head><body><h1>"
        + html.escape(title)
        + "</h1><p>Vamoverse wants to:</p>"
        + f'<form method="post" action="/{provider}/consent">{hidden}{rows}'
        + '<button type="submit" name="decision" value="allow">Allow</button> '
        + '<button type="submit" name="decision" value="deny">Not now</button></form>'
        + "<p><small>Test double. Nothing leaves this machine.</small></p></body></html>"
    )


def event_rows(events):
    out = []
    for e in sorted(events, key=lambda x: x.get("sort", "")):
        out.append(
            f"<tr><td>{html.escape(e.get('title', ''))}</td><td>{html.escape(e.get('start', ''))}</td>"
            f"<td>{html.escape(e.get('end', ''))}</td><td>{html.escape(e.get('place', ''))}</td>"
            f"<td>{html.escape(e.get('ref', ''))}</td><td>{html.escape(e.get('note', ''))}</td></tr>"
        )
    return "".join(out)


def index(world):
    parts = [
        "<!doctype html><html><head><meta charset=utf-8><title>Calendar double</title></head><body>",
        "<h1>Calendar double</h1><p>Test stand-in for Google Calendar and Outlook. Nothing leaves this machine.</p>",
    ]
    for provider in ("google", "outlook"):
        parts.append(f"<h2>{provider}</h2>")
        for cal in world.calendars(provider):
            name = cal.get("summary") or cal.get("name")
            ref = cal["id"]
            with world.lock:
                stored = dict(world.providers[provider]["events"].get(ref, {}))
            if provider == "google":
                shown = [
                    {
                        "title": v.get("summary", ""),
                        "start": v.get("start", {}).get("dateTime", ""),
                        "end": v.get("end", {}).get("dateTime", ""),
                        "place": v.get("location", ""),
                        "ref": k,
                        "note": v.get("description", ""),
                        "sort": v.get("start", {}).get("dateTime", ""),
                    }
                    for k, v in stored.items()
                ]
            else:
                shown = [
                    {
                        "title": v.get("subject", ""),
                        "start": v.get("start", {}).get("dateTime", ""),
                        "end": v.get("end", {}).get("dateTime", ""),
                        "place": v.get("location", {}).get("displayName", ""),
                        "ref": k,
                        "note": v.get("transactionId", ""),
                        "sort": v.get("start", {}).get("dateTime", ""),
                    }
                    for k, v in stored.items()
                ]
            parts.append(f"<h3>{html.escape(name)} <small>{html.escape(ref)} · {len(shown)} events</small></h3>")
            if shown:
                parts.append("<table border=1><tr><th>Title</th><th>Start</th><th>End</th><th>Place</th><th>Ref</th><th>Ours</th></tr>")
                parts.append(event_rows(shown))
                parts.append("</table>")
            else:
                parts.append("<p>No events.</p>")
    with world.lock:
        calls = list(world.calls[-25:])
    parts.append("<h2>Last calls</h2><table border=1><tr><th>Time</th><th>Method</th><th>Path</th><th>Status</th></tr>")
    for c in reversed(calls):
        when = time.strftime("%H:%M:%S", time.localtime(c["t"]))
        parts.append(
            f"<tr><td>{when}</td><td>{html.escape(c['method'])}</td><td>{html.escape(c['path'])}</td><td>{c['status']}</td></tr>"
        )
    parts.append("</table><p><a href=/calls>Full call log (JSON)</a></p></body></html>")
    return "".join(parts)
