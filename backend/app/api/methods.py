from collections.abc import Callable, Coroutine
from typing import Any

from fastapi import Request, Response
from fastapi.routing import APIRoute

from app.api.http import head_response

_HTTP_METHODS = ("GET", "POST", "PUT", "DELETE", "PATCH", "HEAD", "OPTIONS")


def allow_header(methods: set[str]) -> str:
    implemented = set(methods) - {"HEAD", "OPTIONS"}
    return ", ".join(sorted([*implemented, "OPTIONS"] + (["HEAD"] if "GET" in implemented else [])))


def head_passthrough(endpoint: Any) -> Any:
    endpoint.head_passthrough = True
    return endpoint


class MethodsRoute(APIRoute):
    def __init__(self, *args: Any, **kwargs: Any) -> None:
        super().__init__(*args, **kwargs)
        self.implemented = set(self.methods or ()) - {"HEAD", "OPTIONS"}
        self.methods = set[str](_HTTP_METHODS)

    def get_route_handler(self) -> Callable[[Request], Coroutine[Any, Any, Response]]:
        base = super().get_route_handler()

        async def handler(request: Request) -> Response:
            if request.method == "OPTIONS":
                return Response(b"", 204, headers={"Allow": allow_header(self.implemented)})
            if request.method == "HEAD" and "GET" in self.implemented:
                if getattr(self.endpoint, "head_passthrough", False):
                    return await base(request)
                get_scope = dict(request.scope)
                get_scope["method"] = "GET"
                return head_response(await base(Request(get_scope, request.receive)))
            if request.method not in self.implemented:
                return Response(b"", 405)
            return await base(request)

        return handler
