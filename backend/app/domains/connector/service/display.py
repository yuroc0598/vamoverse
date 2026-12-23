from typing import Any

from app.domains.connector.service.preapprovals import family_for_redirect_uri, host_of


def client_display_for(client_name: str, redirect_uris: list[str]) -> dict[str, Any]:
    hosts = list(dict.fromkeys(h for h in (host_of(u) for u in redirect_uris) if h))
    families = {family_for_redirect_uri(u) for u in redirect_uris}
    verified = len(hosts) > 0 and len(families) == 1 and None not in families and "other" not in families
    return {"name": client_name if verified else ", ".join(hosts) or client_name, "verified": verified, "hosts": hosts}
