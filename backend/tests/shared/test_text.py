from __future__ import annotations

import app.core.text
from tests.shared._codec import run_table


def _fill(template, vals):
    return app.core.text.fill(template, **vals)


def _sort_key(words):
    return sorted(words, key=app.core.text.sort_key)


CALLS = {
    "trim": app.core.text.trim,
    "isBlank": app.core.text.is_blank,
    "length": app.core.text.length,
    "codePoints": app.core.text.code_points,
    "cut": app.core.text.cut,
    "compare": app.core.text.compare,
    "wellFormed": app.core.text.well_formed,
    "collapseSpace": app.core.text.collapse_space,
    "encodeUriComponent": app.core.text.encode_uri_component,
    "queryString": app.core.text.query_string,
    "fill": _fill,
    "sortKey": _sort_key,
}


def test_text_vectors():
    run_table(CALLS, "text")
