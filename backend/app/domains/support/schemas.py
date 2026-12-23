from typing import Annotated

from pydantic import Field, StringConstraints

from app.core.bodies import Body


class SupportMessageIn(Body):
    message: Annotated[
        str, StringConstraints(strip_whitespace=True, min_length=1, max_length=2000), Field(description="What to tell support, up to 2000 characters.")
    ]
