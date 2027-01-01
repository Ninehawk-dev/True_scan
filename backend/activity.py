"""Names for the ids in the audit log, for the activity pages.

The log keeps ids (`account:8`, `job:5`), because a name can change later and an id cannot. People read
names, so a page of the log is sent with both.
"""
import re

from database import get_db

_TARGET = re.compile(r"([a-z_]+):(\d+)")

# What a target's kind is called: the collection it lives in, and the first of these fields that is filled.
_KINDS = {
    "account": ("accounts", ("name", "username")),
    "brand": ("brands", ("name",)),
    "vendor": ("vendors", ("name",)),
    "press": ("presses", ("name",)),
    "job": ("print_jobs", ("name",)),
    "pattern": ("patterns", ("serial_number",)),
    "offer": ("offers", ("headline",)),
    "report": ("reports", ("ref",)),
}


def names_for(events: list[dict]) -> dict[str, str]:
    """{"account:8": "Lata Sample", ...} for everything these events acted on, with one read per kind and
    not one per event. Something deleted since is left out: the event's own before/after says what it was."""
    wanted: dict[str, set] = {}
    for event in events:
        for kind, number in _TARGET.findall(event.get("target") or ""):
            if kind in _KINDS:
                wanted.setdefault(kind, set()).add(int(number))
    names = {}
    for kind, ids in wanted.items():
        collection, fields = _KINDS[kind]
        for doc in get_db()[collection].find({"id": {"$in": sorted(ids)}}, {"_id": 0, "id": 1, **{f: 1 for f in fields}}):
            name = next((doc[f] for f in fields if doc.get(f)), None)
            if name:
                names[f"{kind}:{doc['id']}"] = str(name)
    return names


def people(accounts: list[dict]) -> dict[str, str]:
    """{username: name} for the accounts that have a name of their own."""
    return {a["username"]: a["name"] for a in accounts if a.get("name")}


def usernames_called(text: str, names: dict[str, str]) -> list[str]:
    """The usernames of the people whose name contains `text`, so the log can be searched by name too."""
    needle = text.strip().lower()
    return sorted(u for u, name in names.items() if needle and needle in name.lower())


def targets_of(event: dict, names: dict[str, str]) -> dict[str, str]:
    """The names this one event needs."""
    keys = (f"{kind}:{number}" for kind, number in _TARGET.findall(event.get("target") or ""))
    return {k: names[k] for k in keys if k in names}
