"""Only the Express server may call this service. People sign in there, with JWT and bcrypt."""

from __future__ import annotations

import hmac
import os

from fastapi import Header, HTTPException


def guard(x_service_token: str = Header(default="")) -> None:
    if not hmac.compare_digest(x_service_token.encode(), os.getenv("AI_SERVICE_TOKEN", "local-dev-token").encode()):
        raise HTTPException(401, "This service only accepts calls from the backend.")
