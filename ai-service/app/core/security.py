"""Service-to-service authentication.

This service is never called by browsers. Only the Express backend calls it,
and it proves its identity with a shared secret in the X-Internal-Api-Key header.
"""

import secrets
from typing import Annotated

from fastapi import Depends, Header, HTTPException, status

from app.core.config import Settings, get_settings


def require_internal_api_key(
    settings: Annotated[Settings, Depends(get_settings)],
    x_internal_api_key: Annotated[str | None, Header()] = None,
) -> None:
    """FastAPI dependency: rejects the request unless the shared secret matches.

    `secrets.compare_digest` takes the same time whether the first or the last
    character is wrong. A plain `==` returns earlier on an early mismatch, and
    an attacker can measure that to guess the key one character at a time.
    """
    supplied = (x_internal_api_key or "").encode()
    expected = settings.internal_api_key.encode()
    if not secrets.compare_digest(supplied, expected):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid or missing internal API key",
        )
