from collections.abc import Iterator
from importlib import import_module
from pathlib import Path

from fastapi import APIRouter, FastAPI

from app.api.errors import ERRORS
from app.api.route import operation_name

BACKEND = Path(__file__).parent.parent.parent


def areas() -> Iterator[APIRouter]:
    domains = BACKEND / "app" / "domains"
    for file in sorted([*domains.glob("*/router.py"), *domains.glob("*/routers/[a-z]*.py")]):
        yield import_module(".".join(file.relative_to(BACKEND).with_suffix("").parts)).router


def include_areas(target: FastAPI) -> None:
    for area in areas():
        target.include_router(area, prefix="/v1", responses=ERRORS, generate_unique_id_function=operation_name)
