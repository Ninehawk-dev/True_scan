"""Calibration and bench data, kept in a SQL database of their own, apart from MongoDB.

The live app's MongoDB (shopper scans, labels, accounts) never holds calibration or bench rows,
and this store never holds anything a shopper or a brand sees. The one link between them is a
deliberate publish (publish_api), which copies a fitted model into MongoDB's published_models.

Production: Postgres in its own container, BENCH_DATABASE_URL=postgresql://... in the server .env.
Development and tests: a SQLite file (sqlite:///path), so no Postgres is needed to run them.

Each table holds one JSON document per row, with the id and creation time as real columns:

    id          integer, assigned by the database
    created_at  when the row was written
    doc         the row's fields as JSON (scores, measures, the bench's truth, phone and light)
"""
from __future__ import annotations

import json
import sqlite3
import threading
from contextlib import contextmanager
from datetime import datetime
from typing import Any, Iterator, Optional

import config

TABLES = ("calibration_scans", "calibration_grid_reads", "calibration_checks", "calibration_models",
          "bench_photos")


class NotConfigured(RuntimeError):
    """No bench database is set (BENCH_DATABASE_URL) where one is required."""


def _encode(value: Any) -> Any:
    if isinstance(value, datetime):
        return value.isoformat()
    if hasattr(value, "item"):  # numpy numbers
        return value.item()
    raise TypeError(f"Can't store a {type(value).__name__} in the bench database")


def _restore(doc: dict) -> dict:
    """Times come back as datetimes, as they were written (keys ending in _at)."""
    for key, value in doc.items():
        if key.endswith("_at") and isinstance(value, str):
            try:
                doc[key] = datetime.fromisoformat(value)
            except ValueError:
                pass
    return doc


class Store:
    def __init__(self, url: str):
        self.url = url
        self.postgres = url.startswith(("postgres://", "postgresql://"))
        if self.postgres:
            try:
                import psycopg  # noqa: F401  (production dependency)
            except ImportError as exc:
                raise NotConfigured("BENCH_DATABASE_URL is a Postgres address but psycopg isn't installed") from exc
        elif url.startswith("sqlite:///"):
            self._path = url[len("sqlite:///"):]
        else:
            raise NotConfigured("BENCH_DATABASE_URL must start with postgresql:// or sqlite:///")
        self._create()

    # ── connection ────────────────────────────────────────────────────────
    @contextmanager
    def _cursor(self) -> Iterator[Any]:
        """One short connection per call: calibration is low volume, and this is safe across the
        threads the server answers requests on."""
        if self.postgres:
            import psycopg
            with psycopg.connect(self.url, connect_timeout=5) as conn:
                with conn.cursor() as cur:
                    yield cur
        else:
            conn = sqlite3.connect(self._path, timeout=10)
            try:
                cur = conn.cursor()
                yield cur
                conn.commit()
            finally:
                conn.close()

    def _sql(self, text: str) -> str:
        """Placeholders: ? for a value, ?J for a JSON document (cast to JSONB on Postgres)."""
        if not self.postgres:
            return text.replace("?J", "?")
        return text.replace("?J", "%s::jsonb").replace("?", "%s")

    def _create(self) -> None:
        key = "BIGSERIAL PRIMARY KEY" if self.postgres else "INTEGER PRIMARY KEY AUTOINCREMENT"
        when = "TIMESTAMP" if self.postgres else "TEXT"
        body = "JSONB" if self.postgres else "TEXT"
        with self._cursor() as cur:
            for table in TABLES:
                cur.execute(f"CREATE TABLE IF NOT EXISTS {table} "
                            f"(id {key}, created_at {when} NOT NULL, doc {body} NOT NULL)")

    @staticmethod
    def _table(name: str) -> str:
        if name not in TABLES:
            raise ValueError(f"Unknown bench table {name!r}")
        return name

    def _when(self, value: Optional[datetime]) -> Any:
        value = value or datetime.utcnow()
        return value if self.postgres else value.isoformat()

    @staticmethod
    def _body(doc: dict) -> str:
        return json.dumps({k: v for k, v in doc.items() if k != "id"}, default=_encode)

    @staticmethod
    def _row(row) -> dict:
        ident, raw = row
        doc = raw if isinstance(raw, dict) else json.loads(raw)
        return _restore({"id": ident, **doc})

    # ── documents ─────────────────────────────────────────────────────────
    def insert(self, table: str, doc: dict) -> int:
        """Write a new row and return its id (also set on `doc`)."""
        table = self._table(table)
        with self._cursor() as cur:
            cur.execute(self._sql(f"INSERT INTO {table} (created_at, doc) VALUES (?, ?J) RETURNING id"),
                        (self._when(doc.get("created_at")), self._body(doc)))
            doc["id"] = int(cur.fetchone()[0])
        return doc["id"]

    def put(self, table: str, ident: int, doc: dict) -> None:
        """Write the row with this id, replacing it if it exists (the single working model)."""
        table = self._table(table)
        with self._cursor() as cur:
            cur.execute(self._sql(f"INSERT INTO {table} (id, created_at, doc) VALUES (?, ?, ?J) "
                                  "ON CONFLICT (id) DO UPDATE SET doc = excluded.doc"),
                        (ident, self._when(None), self._body(doc)))

    def get(self, table: str, ident: int) -> Optional[dict]:
        table = self._table(table)
        with self._cursor() as cur:
            cur.execute(self._sql(f"SELECT id, doc FROM {table} WHERE id = ?"), (ident,))
            row = cur.fetchone()
        return self._row(row) if row else None

    def all(self, table: str) -> list[dict]:
        """Every row, oldest first."""
        table = self._table(table)
        with self._cursor() as cur:
            cur.execute(f"SELECT id, doc FROM {table} ORDER BY id")
            rows = cur.fetchall()
        return [self._row(r) for r in rows]

    def update(self, table: str, ident: int, fields: dict) -> bool:
        """Merge fields into a row. False when there is no such row."""
        current = self.get(table, ident)
        if current is None:
            return False
        current.update(fields)
        with self._cursor() as cur:
            cur.execute(self._sql(f"UPDATE {table} SET doc = ?J WHERE id = ?"), (self._body(current), ident))
        return True

    def delete(self, table: str, ident: int) -> bool:
        table = self._table(table)
        with self._cursor() as cur:
            cur.execute(self._sql(f"DELETE FROM {table} WHERE id = ?"), (ident,))
            return cur.rowcount > 0

    def clear(self, table: str) -> None:
        table = self._table(table)
        with self._cursor() as cur:
            cur.execute(f"DELETE FROM {table}")


_store: Optional[Store] = None
_lock = threading.Lock()


def _default_url() -> Optional[str]:
    if config.BENCH_DATABASE_URL:
        return config.BENCH_DATABASE_URL
    if config.IS_PRODUCTION:
        return None  # production uses its own Postgres, never a file it might lose
    import os
    os.makedirs(config.DATA_DIR, exist_ok=True)
    return "sqlite:///" + os.path.join(config.DATA_DIR, "bench.db")


def store() -> Store:
    """The bench database. Raises NotConfigured when production has none set."""
    global _store
    with _lock:
        if _store is None:
            url = _default_url()
            if not url:
                raise NotConfigured("The bench database isn't set up (BENCH_DATABASE_URL).")
            _store = Store(url)
        return _store


def use(url: Optional[str]) -> None:
    """Point the app at another bench database (tests), or forget it so the next call reconnects."""
    global _store
    with _lock:
        _store = Store(url) if url else None
