import re
from urllib.parse import urlsplit

from app.api.well_known import EXCLUDED_PATHS
from app.domains.bookings.service.links import booking_path
from app.domains.events.service.links import registration_path
from app.shared.wording import APP_ROUTES, CHAT_UPDATE_ACTIONS, CHAT_UPDATE_SECOND_ACTIONS


def _matches(pattern: str, path: str) -> bool:
    wanted = pattern.split("/")
    seen = path.split("/")
    return len(wanted) == len(seen) and all(w == s or w.startswith(":") for w, s in zip(wanted, seen, strict=True))


def _routed(link: str) -> bool:
    path = urlsplit(link, allow_fragments=False).path if "://" in link else link.split("?")[0]
    if any(re.fullmatch(p.replace("*", ".*"), path) for p in EXCLUDED_PATHS):
        return True
    return any(_matches(route["pattern"], path) for route in APP_ROUTES)


def test_every_server_written_link_is_routed() -> None:
    links = [
        f"{booking_path('bkg_x')}&paid=1",
        registration_path("reg_x"),
        "/p/some-coach",
        "/q/ABC123",
        "/s/ses_x",
        "/series/off_x",
        "/sessions/ses_x",
        "/sessions/detail?side=coach&session=ses_x",
        "/events/evt_x",
        "/e/evt_x?option=opt_x&partner=ppp",
        "/messages?filter=requests",
        "/settings/business",
        "/settings/payouts?refresh=1",
        "/pay/return?status=paid&to=xyz",
        "/admin",
        "/login?next=%2Ftoday",
    ]
    links += [action["path"] for action in CHAT_UPDATE_ACTIONS.values()]
    links += [action["path"] for action in CHAT_UPDATE_SECOND_ACTIONS.values() if action]
    assert links and len({link.split("?")[0].split("/")[1] for link in links}) > 8
    assert [link for link in links if not _routed(link)] == []
