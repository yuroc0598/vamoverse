import json
import sys
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlencode, urlsplit

sys.path.insert(0, str(Path(__file__).parent))

import google
import outlook
import pages
from store import World

WORLD = World()
TITLES = {"google": "Sign in with Google", "outlook": "Sign in to Outlook"}
BASES = {"google": "calendar/v3", "outlook": "v1.0"}


def send(handler, status, body, content="application/json", extra=None):
    data = body.encode() if isinstance(body, str) else json.dumps(body).encode() if body is not None else b""
    handler.send_response(status)
    handler.send_header("Content-Type", content)
    handler.send_header("Content-Length", str(len(data)))
    for key, value in (extra or {}).items():
        handler.send_header(key, value)
    handler.end_headers()
    handler.wfile.write(data)


def read_body(handler):
    try:
        size = int(handler.headers.get("Content-Length", "0"))
    except ValueError:
        size = 0
    return handler.rfile.read(size) if size > 0 else b""


def failed_body(provider, rule):
    if provider == "google":
        _, body = google.error(rule["status"], "Injected failure.", "injectedFailure")
    elif provider == "outlook":
        _, body = outlook.error(rule["status"], "InjectedFailure", "Injected failure.")
    else:
        body = {"error": "injected"}
    extra = {"Retry-After": str(rule["retry_after"])} if rule["retry_after"] else None
    return body, extra


def failed(provider, method, path):
    rule = WORLD.match_rule(provider, method, path)
    if not rule:
        return None
    if rule["delay_ms"]:
        time.sleep(min(rule["delay_ms"], 30000) / 1000)
    if not rule["status"]:
        return None
    body, extra = failed_body(provider, rule)
    return rule["status"], body, extra


def consent_page(provider, query):
    scopes = [s for s in query.get("scope", "").split(" ") if s] or ["openid"]
    kept = {k: query[k] for k in ("client_id", "redirect_uri", "state", "code_challenge", "code_challenge_method") if k in query}
    return 200, pages.consent(provider, TITLES[provider], kept, scopes), "text/html"


def consent_done(provider, form):
    redirect = form.get("redirect_uri", "")
    state = form.get("state", "")
    if form.get("decision") != "allow":
        return 303, None, redirect + ("&" if "?" in redirect else "?") + urlencode({"error": "access_denied", "state": state})
    granted = form.get("scope", "")
    scopes = granted.split(",") if granted else []
    code = WORLD.issue_code(provider, scopes, redirect, form.get("code_challenge", ""), form.get("code_challenge_method", "S256"))
    return 303, None, redirect + ("&" if "?" in redirect else "?") + urlencode({"code": code, "state": state})


def admin(handler, method, path, query, raw):
    if path == "/admin/reset" and method == "POST":
        WORLD.reset()
        return 200, {"ok": True}
    if path == "/admin/fail" and method == "POST":
        form = json.loads(raw.decode() or "{}")
        WORLD.add_rule(
            form.get("provider", "*"),
            form.get("method", "GET"),
            form.get("prefix", "/"),
            int(form.get("times", 1)),
            int(form.get("status", 500)),
            int(form.get("retry_after", 0) or 0),
            int(form.get("delay_ms", 0) or 0),
            form.get("then", ""),
        )
        return 200, {"ok": True}
    if path == "/admin/fail" and method == "GET":
        with WORLD.lock:
            return 200, {"rules": list(WORLD.rules)}
    if path == "/admin/fail" and method == "DELETE":
        WORLD.clear_rules()
        return 200, {"ok": True}
    if path == "/admin/revoke" and method == "POST":
        WORLD.revoke_all(json.loads(raw.decode() or "{}").get("provider", "google"))
        return 200, {"ok": True}
    if path == "/admin/remove-calendar" and method == "POST":
        form = json.loads(raw.decode() or "{}")
        WORLD.remove_calendar(form.get("provider", "google"), form.get("id", ""))
        return 200, {"ok": True}
    if path == "/admin/event" and method == "POST":
        form = json.loads(raw.decode() or "{}")
        with WORLD.lock:
            events = WORLD.providers[form.get("provider", "google")]["events"].setdefault(form.get("calendar", ""), {})
            if form.get("op") == "delete":
                events.pop(form.get("id", ""), None)
            elif form.get("id", "") in events:
                events[form["id"]].update(form.get("fields", {}))
        return 200, {"ok": True}
    if path == "/admin/token-life" and method == "POST":
        form = json.loads(raw.decode() or "{}")
        WORLD.set_token_life(form.get("provider", "google"), int(form.get("seconds", 3600)))
        return 200, {"ok": True}
    if path == "/admin/seed-foreign" and method == "POST":
        WORLD.seed_foreign()
        return 200, {"ok": True}
    if path == "/admin/state" and method == "GET":
        with WORLD.lock:
            return 200, {p: {"calendars": len(s["calendars"]), "events": {k: len(v) for k, v in s["events"].items()}} for p, s in WORLD.providers.items()}
    return 404, {"error": "unknown admin path"}


class Handler(BaseHTTPRequestHandler):
    server_version = "CalendarDouble/1"

    def route(self):
        split = urlsplit(self.path)
        query = {k: v[0] for k, v in parse_qs(split.query).items()}
        raw = read_body(self)
        form = {k: (",".join(v) if k == "scope" and self.path.endswith("/consent") else v[0]) for k, v in parse_qs(raw.decode()).items()}
        if split.path == "/":
            return 200, pages.index(WORLD), "text/html", None
        if split.path == "/calls":
            with WORLD.lock:
                return 200, {"calls": list(WORLD.calls)}, "application/json", None
        if split.path.startswith("/admin/"):
            status, body = admin(self, self.command, split.path, query, raw)
            return status, body, "application/json", None
        for provider in ("google", "outlook"):
            if split.path == f"/{provider}/auth" or split.path == f"/{provider}/authorize":
                if self.command != "GET":
                    return 405, {"error": "method not allowed"}, "application/json", None
                status, body, content = consent_page(provider, query)
                return status, body, content, None
            if split.path == f"/{provider}/consent":
                status, body, where = consent_done(provider, form)
                return status, body or {}, "application/json", {"Location": where}
            if split.path == f"/{provider}/token":
                hit = failed(provider, self.command, split.path)
                if hit:
                    return hit[0], hit[1], "application/json", hit[2]
                mod = google if provider == "google" else outlook
                status, body = mod.token(WORLD, form)
                return status, body, "application/json", None
            if provider == "google" and split.path == "/google/revoke":
                status, body = google.revoke(WORLD, query, form)
                return status, body, "application/json", None
            base = f"/{provider}/{BASES[provider]}/"
            if split.path.startswith(base):
                rule = WORLD.match_rule(provider, self.command, split.path)
                if rule and rule["delay_ms"]:
                    time.sleep(min(rule["delay_ms"], 30000) / 1000)
                try:
                    parsed = json.loads(raw.decode()) if raw else {}
                except ValueError:
                    parsed = {}
                mod = google if provider == "google" else outlook
                headers = {k.lower(): v for k, v in self.headers.items()}
                if rule and rule.get("then") == "create" and self.command == "POST":
                    mod.api(WORLD, self.command, split.path[len(base):].split("/"), query, parsed, headers)
                    body, extra = failed_body(provider, rule)
                    return rule["status"], body, "application/json", extra
                if rule and rule["status"]:
                    body, extra = failed_body(provider, rule)
                    return rule["status"], body, "application/json", extra
                status, body = mod.api(WORLD, self.command, split.path[len(base):].split("/"), query, parsed, headers)
                return status, body, "application/json", None
        return 404, {"error": "unknown path"}, "application/json", None

    def answer(self):
        try:
            status, body, content, extra = self.route()
        except BrokenPipeError:
            return
        except Exception as raised:
            status, body, content, extra = 500, {"error": f"{type(raised).__name__}: {raised}"}, "application/json", None
        if status == 303 and extra and "Location" in extra:
            self.send_response(303)
            self.send_header("Location", extra["Location"])
            self.send_header("Content-Length", "0")
            self.end_headers()
            WORLD.log(self.command, urlsplit(self.path).path, status)
            return
        try:
            send(self, status, body, content, extra)
        except BrokenPipeError:
            pass
        WORLD.log(self.command, urlsplit(self.path).path, status)

    def do_GET(self):
        self.answer()

    def do_POST(self):
        self.answer()

    def do_PUT(self):
        self.answer()

    def do_PATCH(self):
        self.answer()

    def do_DELETE(self):
        self.answer()

    def log_message(self, *args):
        pass


def main():
    port = 8471
    for arg in sys.argv[1:]:
        if arg.startswith("--port="):
            port = int(arg.split("=", 1)[1])
    server = ThreadingHTTPServer(("127.0.0.1", port), Handler)
    print(f"double on http://127.0.0.1:{port}", flush=True)
    server.serve_forever()


if __name__ == "__main__":
    main()
