from collections import Counter

from app.main import app


def _addresses() -> list[str]:
    found = []
    for included in app.routes:
        router = getattr(included, "original_router", None)
        for route in router.routes if router is not None else []:
            found += [f"{method} {route.path}" for method in getattr(route, "methods", None) or []]
    return found


def test_no_two_operations_share_an_address() -> None:
    addresses = _addresses()
    assert len(addresses) > 300
    assert {address for address, count in Counter(addresses).items() if count > 1} == set()
