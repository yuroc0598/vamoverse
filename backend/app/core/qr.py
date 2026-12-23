import segno


def can_draw_qr(text: str) -> bool:
    try:
        segno.make(text, error="m", micro=False, boost_error=False)
        return True
    except ValueError:
        return False
