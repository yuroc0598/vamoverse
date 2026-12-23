from typing import Any

from app.commands.registry import Context, NoInput, command
from app.domains.app_info.service import capabilities


@command(
    "app.capabilities",
    access="user",
    mutates=False,
    summary="Which app surfaces are on for this build: connector (Connect AI agents), eventDetails (event details redesign) and privacy (find-me-by switches). Clients gate UI on these; every connect.* still enforces connector_off server-side.",
)
async def get_capabilities(ctx: Context, data: NoInput) -> Any:
    return capabilities()
