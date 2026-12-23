from typing import Literal

from app.core import settings, text

type ReturnStatus = Literal["paid", "card_saved", "cancelled", "done"]


def return_url(to: str, status: ReturnStatus) -> str:
    return f"{settings.app_url()}/pay/return?status={status}&to={text.encode_uri_component(to)}"
