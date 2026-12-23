import hashlib
import json
from typing import Annotated

from fastapi import Depends, Query, Request

from app.core.paging import PageRequest, unpack


async def page_request(
    request: Request, limit: Annotated[int, Query(ge=1, le=200)] = 100, cursor: Annotated[str | None, Query(max_length=600)] = None
) -> PageRequest:
    filters = sorted((key, value) for key, value in request.query_params.multi_items() if key not in ("limit", "cursor"))
    asked = [request.url.path, filters, (await request.body()).decode(errors="replace")]
    scope = hashlib.sha256(json.dumps(asked).encode()).hexdigest()[:16]
    return PageRequest(limit, scope, unpack(cursor, scope) if cursor else None)


PageOf = Annotated[PageRequest, Depends(page_request)]
