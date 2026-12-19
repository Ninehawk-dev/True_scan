"""Photo checks run off the event loop, one at a time."""
import asyncio
import threading
import time

from engine_runner import run_engine


def test_the_event_loop_keeps_answering_while_a_photo_is_checked():
    async def scenario():
        started = time.monotonic()
        check = asyncio.create_task(run_engine(time.sleep, 0.4))
        await asyncio.sleep(0.05)                  # a health check, a dashboard request...
        answered_after = time.monotonic() - started
        await check
        return answered_after
    assert asyncio.run(scenario()) < 0.3


def test_only_one_check_runs_at_a_time():
    running, most = [0], [0]
    guard = threading.Lock()

    def check(_):
        with guard:
            running[0] += 1
            most[0] = max(most[0], running[0])
        time.sleep(0.05)
        with guard:
            running[0] -= 1
        return "done"

    async def scenario():
        return await asyncio.gather(*(run_engine(check, i) for i in range(4)))
    assert asyncio.run(scenario()) == ["done"] * 4
    assert most[0] == 1


def test_keyword_arguments_and_errors_pass_through():
    def engine(path, uploads_dir=None):
        if path == "bad":
            raise ValueError("unreadable")
        return {"path": path, "uploads": uploads_dir}

    assert asyncio.run(run_engine(engine, "p.jpg", uploads_dir="u")) == {"path": "p.jpg", "uploads": "u"}
    try:
        asyncio.run(run_engine(engine, "bad"))
    except ValueError as exc:
        assert str(exc) == "unreadable"
    else:
        raise AssertionError("the engine's error must reach the caller")
