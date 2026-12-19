"""Runs the verification engine off the event loop, one photo at a time.

Checking a photo takes whole seconds of CPU. Run on the event loop, it stopped the server from
answering anything else (health checks, dashboards, QR pages) and stopped gunicorn's heartbeat, so a
slow photo got the worker killed. Here the check runs in a worker thread, and a lock lets one check
run at a time: the server has two cores, and two checks at once only make both slow.
"""
import threading
from typing import Any, Callable

from starlette.concurrency import run_in_threadpool

_one_at_a_time = threading.Lock()


def _locked(fn: Callable[..., Any], *args: Any, **kwargs: Any) -> Any:
    with _one_at_a_time:
        return fn(*args, **kwargs)


async def run_engine(fn: Callable[..., Any], *args: Any, **kwargs: Any) -> Any:
    """Call fn(*args, **kwargs) in a worker thread, after any check already running finishes."""
    return await run_in_threadpool(_locked, fn, *args, **kwargs)
