import re

from fastapi import APIRouter, Response

from app.api.http import reply
from app.api.methods import MethodsRoute
from app.core.settings import apple_team_id
from app.shared.wording import APP_ROUTES

router = APIRouter(route_class=MethodsRoute)

IOS_BUNDLE_ID = "com.vamoverse.app"
EXCLUDED_PATHS = ["/api/*", "/dev/*", "/pay/*", "/admin", "/admin/*", "/login", "/onboarding"]
SKIP_SCREENS = frozenset({"home", "signIn", "onboarding"})
PARAM = re.compile(r":[^/]+")


def claimed_paths() -> list[str]:
    found: dict[str, None] = {}
    for route in APP_ROUTES:
        if route.get("target") != "native" or route.get("screen") in SKIP_SCREENS:
            continue
        found[PARAM.sub("*", route.get("pattern", ""))] = None
    return list(found)


def app_site_association(team_id: str) -> dict[str, object]:
    app_id = f"{team_id}.{IOS_BUNDLE_ID}"
    return {
        "applinks": {
            "details": [
                {
                    "appIDs": [app_id],
                    "components": [
                        *[{"/": path, "exclude": True, "comment": "Stays on the web"} for path in EXCLUDED_PATHS],
                        *[{"/": path} for path in claimed_paths()],
                    ],
                }
            ]
        },
        "webcredentials": {"apps": [app_id]},
    }


@router.get("/.well-known/apple-app-site-association")
async def apple_app_site_association() -> Response:
    team_id = apple_team_id()
    if not team_id:
        return reply({"error": "Not configured"}, 404)
    return reply(
        app_site_association(team_id),
        headers={"Cache-Control": "public, max-age=3600"},
    )
