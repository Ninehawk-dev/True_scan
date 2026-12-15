"""Who is on the other end of a request."""
from typing import Optional

from fastapi import Request

import config


def client_ip(request: Request) -> Optional[str]:
    """The caller's address.

    Behind a proxy, X-Forwarded-For is a list the caller can write the start of; every proxy adds
    the address it saw to the END. So the trustworthy entry is counted from the right:
    TRUSTED_PROXY_HOPS is how many proxies of ours sit in front of this server (Render adds one).
    With no header the request came straight to us, and the socket address is the answer.
    """
    parts = [p.strip() for p in request.headers.get("x-forwarded-for", "").split(",") if p.strip()]
    if parts and config.TRUSTED_PROXY_HOPS > 0:
        return parts[max(len(parts) - config.TRUSTED_PROXY_HOPS, 0)]
    return request.client.host if request.client else None
