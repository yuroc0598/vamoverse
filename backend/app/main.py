from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

from fastapi import FastAPI, Request

from app.api.docs import DESCRIPTION, TAGS, describe
from app.api.errors import handle_errors
from app.api.http import visitor_of_website
from app.api.load import load_routers
from app.api.methods import MethodsRoute
from app.commands.load import load_commands
from app.core import background, db, settings


@asynccontextmanager
async def lifespan(_: FastAPI) -> AsyncIterator[None]:
    missing = settings.missing_production_config()
    if missing:
        raise RuntimeError(f"Missing settings: {', '.join(missing)}")
    load_commands()
    async with db.opened(settings.pool_size()):
        yield
        await background.settle()


app = FastAPI(
    title="Vamoverse API",
    version="1",
    description=DESCRIPTION,
    openapi_tags=TAGS,
    lifespan=lifespan,
    openapi_url=None if settings.is_production() else "/openapi.json",
    docs_url=None if settings.is_production() else "/docs",
    redoc_url=None,
    redirect_slashes=False,
    separate_input_output_schemas=False,
)
app.router.route_class = MethodsRoute
app.add_middleware(background.AfterResponse)
handle_errors(app)
describe(app)
load_routers(app)


@app.get("/api/health", include_in_schema=False)
async def health(request: Request) -> dict[str, bool]:
    await db.db.query("SELECT 1")
    return {"ok": True, "throughWebsite": visitor_of_website(request) is not None}
