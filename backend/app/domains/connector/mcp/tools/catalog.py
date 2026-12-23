from __future__ import annotations

import json
from pathlib import Path
from typing import Any

from app.domains.connector.mcp.tools.coach import COACH_SCHEMAS, coach_tool_roles, register_coach_tools
from app.domains.connector.mcp.tools.hitter import HITTER_SCHEMAS, hitter_tool_roles, register_hitter_tools
from app.domains.connector.mcp.tools.parent import parent_tool_defs, register_parent_tools
from app.domains.connector.mcp.tools.player import player_tool_defs, register_player_tools

PING_DESCRIPTION = "Liveness probe for the Vamoverse MCP server."

PING_SCHEMA: dict[str, Any] = {"type": "object", "$schema": "https://json-schema.org/draft/2020-12/schema", "properties": {}}

TOOL_ROLES: dict[str, list[str]] = {
    "ping": ["coach", "player", "parent", "hitter"],
    **coach_tool_roles,
    **hitter_tool_roles,
    **{definition["name"]: ["player"] for definition in player_tool_defs},
    **{definition["name"]: ["parent"] for definition in parent_tool_defs},
}

LIST_SCHEMAS: dict[str, Any] = json.loads((Path(__file__).parent / "schemas.json").read_text(encoding="utf-8"))

TOOL_KINDS: dict[str, str] = {
    **dict.fromkeys(coach_tool_roles, "coach"),
    **dict.fromkeys(hitter_tool_roles, "hitter"),
    **{definition["name"]: "player" for definition in player_tool_defs},
    **{definition["name"]: "parent" for definition in parent_tool_defs},
}

VALIDATION_SCHEMAS: dict[str, Any] = {
    **COACH_SCHEMAS,
    **HITTER_SCHEMAS,
    **{definition["name"]: definition["schema"] for definition in player_tool_defs},
    **{definition["name"]: definition["schema"] for definition in parent_tool_defs},
}


def register_all_tools(registry: dict[str, Any]) -> None:
    register_coach_tools(registry)
    register_hitter_tools(registry)
    register_player_tools(registry)
    register_parent_tools(registry)
