import secrets
import threading
import time


def fresh_google_calendars():
    return [
        {"id": "primary", "summary": "Personal", "primary": True, "accessRole": "owner"},
        {"id": "tennis-g1", "summary": "Tennis", "accessRole": "owner"},
        {"id": "holidays-g1", "summary": "Holidays", "accessRole": "reader"},
    ]


def fresh_outlook_calendars():
    return [
        {"id": "cal-default", "name": "Personal", "isDefaultCalendar": True, "canEdit": True},
        {"id": "cal-tennis", "name": "Tennis", "isDefaultCalendar": False, "canEdit": True},
        {"id": "cal-holidays", "name": "Holidays", "isDefaultCalendar": False, "canEdit": False},
    ]


class World:
    def __init__(self):
        self.lock = threading.RLock()
        self.calls = []
        self.rules = []
        self.seq = 0
        self.providers = {}
        self.reset()

    def reset(self):
        with self.lock:
            self.calls = []
            self.rules = []
            self.seq = 0
            self.providers = {
                "google": self._blank(fresh_google_calendars()),
                "outlook": self._blank(fresh_outlook_calendars()),
            }

    def _blank(self, calendars):
        return {
            "codes": {},
            "access": {},
            "refresh": {},
            "calendars": calendars,
            "events": {c["id"] if "id" in c else c.get("id"): {} for c in calendars},
            "token_life": 3600,
        }

    def log(self, method, path, status):
        with self.lock:
            self.calls.append({"t": time.time(), "method": method, "path": path, "status": status})
            del self.calls[:-5000]

    def next_id(self, prefix):
        with self.lock:
            self.seq += 1
            return f"{prefix}{self.seq:06d}{secrets.token_hex(3)}"

    def match_rule(self, provider, method, path):
        with self.lock:
            for rule in self.rules:
                if rule["provider"] in (provider, "*") and rule["method"] in (method, "*") and path.startswith(rule["prefix"]):
                    if rule["times"] > 0:
                        rule["times"] -= 1
                        return rule
            return None

    def add_rule(self, provider, method, prefix, times, status, retry_after, delay_ms, then=""):
        with self.lock:
            self.rules.append(
                {
                    "provider": provider,
                    "method": method,
                    "prefix": prefix,
                    "times": times,
                    "status": status,
                    "retry_after": retry_after,
                    "delay_ms": delay_ms,
                    "then": then,
                }
            )

    def clear_rules(self):
        with self.lock:
            self.rules = []

    def bearer_ok(self, provider, headers):
        auth = headers.get("authorization", "")
        if not auth.startswith("Bearer "):
            return False
        token = auth[7:]
        with self.lock:
            entry = self.providers[provider]["access"].get(token)
        return bool(entry) and entry["expires"] > time.time()

    def issue_code(self, provider, granted, redirect, challenge, method):
        code = f"dd-{provider}-{secrets.token_urlsafe(24)}"
        with self.lock:
            self.providers[provider]["codes"][code] = {
                "granted": granted,
                "redirect": redirect,
                "challenge": challenge,
                "method": method,
                "expires": time.time() + 600,
                "used": False,
            }
        return code

    def take_code(self, provider, code, redirect):
        with self.lock:
            entry = self.providers[provider]["codes"].get(code)
            if not entry or entry["used"] or entry["expires"] < time.time() or entry["redirect"] != redirect:
                return None
            return dict(entry)

    def burn_code(self, provider, code):
        with self.lock:
            entry = self.providers[provider]["codes"].get(code)
            if entry:
                entry["used"] = True

    def mint_tokens(self, provider, granted):
        access = f"ya29.dd-{secrets.token_urlsafe(32)}" if provider == "google" else f"EwD0-dd-{secrets.token_urlsafe(32)}"
        refresh = f"1//dd-{secrets.token_urlsafe(32)}" if provider == "google" else f"0.dd-{secrets.token_urlsafe(32)}"
        with self.lock:
            state = self.providers[provider]
            state["access"][access] = {"expires": time.time() + state["token_life"], "granted": granted}
            state["refresh"][refresh] = {"granted": granted}
        return access, refresh

    def mint_access(self, provider, granted):
        access = f"ya29.dd-{secrets.token_urlsafe(32)}" if provider == "google" else f"EwD0-dd-{secrets.token_urlsafe(32)}"
        with self.lock:
            state = self.providers[provider]
            state["access"][access] = {"expires": time.time() + state["token_life"], "granted": granted}
        return access

    def refresh_ok(self, provider, token):
        with self.lock:
            entry = self.providers[provider]["refresh"].get(token)
            return list(entry["granted"]) if entry else None

    def revoke_token(self, provider, token):
        with self.lock:
            state = self.providers[provider]
            state["access"].pop(token, None)
            state["refresh"].pop(token, None)

    def revoke_all(self, provider):
        with self.lock:
            state = self.providers[provider]
            state["access"] = {}
            state["refresh"] = {}

    def set_token_life(self, provider, seconds):
        with self.lock:
            self.providers[provider]["token_life"] = seconds

    def calendars(self, provider):
        with self.lock:
            return [dict(c) for c in self.providers[provider]["calendars"]]

    def remove_calendar(self, provider, ref):
        with self.lock:
            state = self.providers[provider]
            state["calendars"] = [c for c in state["calendars"] if c["id"] != ref]
            state["events"].pop(ref, None)

    def writable(self, provider, ref):
        with self.lock:
            for c in self.providers[provider]["calendars"]:
                if c["id"] == ref:
                    if provider == "google":
                        return c["accessRole"] in ("owner", "writer")
                    return bool(c["canEdit"])
            return None

    def seed_foreign(self):
        with self.lock:
            google = self.providers["google"]["events"]
            google.setdefault("primary", {})["dentist-f1"] = {
                "kind": "calendar#event",
                "id": "dentist-f1",
                "status": "confirmed",
                "summary": "Dentist",
                "description": "Someone else's event.",
                "location": "Tooth street 1",
                "start": {"dateTime": "2026-12-09T09:00:00-08:00"},
                "end": {"dateTime": "2026-12-09T10:00:00-08:00"},
            }
            google.setdefault("tennis-g1", {})["meeting-f1"] = {
                "kind": "calendar#event",
                "id": "meeting-f1",
                "status": "confirmed",
                "summary": "Team meeting",
                "description": "Someone else's event.",
                "location": "Room B",
                "start": {"dateTime": "2026-12-10T14:00:00-08:00"},
                "end": {"dateTime": "2026-12-10T15:00:00-08:00"},
            }
            outlook = self.providers["outlook"]["events"]
            outlook.setdefault("cal-default", {})["EVT-DENTIST"] = {
                "id": "EVT-DENTIST",
                "subject": "Dentist",
                "body": {"contentType": "text", "content": "Someone else's event."},
                "start": {"dateTime": "2026-12-09T09:00:00", "timeZone": "America/Los_Angeles"},
                "end": {"dateTime": "2026-12-09T10:00:00", "timeZone": "America/Los_Angeles"},
                "location": {"displayName": "Tooth street 1"},
                "isCancelled": False,
                "transactionId": "",
            }
            outlook.setdefault("cal-tennis", {})["EVT-MEETING"] = {
                "id": "EVT-MEETING",
                "subject": "Team meeting",
                "body": {"contentType": "text", "content": "Someone else's event."},
                "start": {"dateTime": "2026-12-10T14:00:00", "timeZone": "America/Los_Angeles"},
                "end": {"dateTime": "2026-12-10T15:00:00", "timeZone": "America/Los_Angeles"},
                "location": {"displayName": "Room B"},
                "isCancelled": False,
                "transactionId": "",
            }
