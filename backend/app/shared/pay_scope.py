from __future__ import annotations

import re

PAY_SCOPE_SHAPE = re.compile(r"^[A-Za-z0-9_-]{22}$")


def valid_pay_scope(value: object) -> bool:
    return isinstance(value, str) and PAY_SCOPE_SHAPE.match(value) is not None
