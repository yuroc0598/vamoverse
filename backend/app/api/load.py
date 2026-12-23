from importlib import import_module
from pkgutil import iter_modules

from fastapi import APIRouter, FastAPI

import app.api
from app.api.v1 import include_areas


def load_routers(target: FastAPI) -> None:
    for module in sorted(iter_modules(app.api.__path__), key=lambda item: item.name):
        router = getattr(import_module(f"app.api.{module.name}"), "router", None) if module.name != "load" else None
        if isinstance(router, APIRouter):
            target.include_router(router, include_in_schema=False)
    include_areas(target)
