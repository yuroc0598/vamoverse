from app.openapi import document


def test_only_read_marked_posts() -> None:
    missing = []
    for path, item in document()["paths"].items():
        if not path.startswith("/v1/"):
            continue
        posting = item.get("post")
        if posting is None:
            continue
        last = path.rsplit("/", 1)[-1]
        if (last in ("quote", "quotes", "preview", "search") or last.endswith("-preview") or path.endswith("/qr/resolve")) and posting.get(
            "x-only-reads"
        ) is not True:
            missing.append(f"POST {path}")
    assert not missing, "\n".join(sorted(missing))
