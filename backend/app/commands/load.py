from importlib import import_module
from importlib.util import find_spec

AREAS = (
    "accounts", "coaches", "availability", "schedule", "bookings", "payments", "packages", "students", "notifications", "support", "devices", "chat",
    "find", "events", "calendar", "todo", "app_info", "assistant", "progress", "photos", "connections", "connector",
)  # fmt: skip


def load_commands() -> None:
    for area in AREAS:
        name = f"app.domains.{area}.commands"
        if find_spec(f"app.domains.{area}") and find_spec(name):
            import_module(name)
