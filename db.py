import os
import sqlite3
import time
from typing import Any


class Database:
    def __init__(self, path: str) -> None:
        self.path = path
        parent = os.path.dirname(os.path.abspath(self.path))
        if parent:
            os.makedirs(parent, exist_ok=True)
        self._init_schema()

    def _connect(self) -> sqlite3.Connection:
        conn = sqlite3.connect(self.path)
        conn.row_factory = sqlite3.Row
        return conn

    def _init_schema(self) -> None:
        with self._connect() as conn:
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS users (
                    user_id INTEGER PRIMARY KEY,
                    username TEXT,
                    full_name TEXT,
                    credits INTEGER NOT NULL DEFAULT 15,
                    created_at INTEGER NOT NULL
                )
                """
            )
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS items (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    user_id INTEGER NOT NULL,
                    item_code TEXT NOT NULL,
                    item_name TEXT NOT NULL,
                    tier INTEGER NOT NULL,
                    created_at INTEGER NOT NULL
                )
                """
            )
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS star_orders (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    user_id INTEGER NOT NULL,
                    pack_code TEXT NOT NULL,
                    stars_amount INTEGER NOT NULL,
                    credits_granted INTEGER NOT NULL,
                    status TEXT NOT NULL DEFAULT 'pending',
                    tg_payment_charge_id TEXT NOT NULL DEFAULT '',
                    created_at INTEGER NOT NULL
                )
                """
            )
            conn.commit()

    def ensure_user(self, user_id: int, username: str | None, full_name: str | None) -> dict[str, Any]:
        now = int(time.time())
        with self._connect() as conn:
            conn.execute(
                """
                INSERT INTO users (user_id, username, full_name, credits, created_at)
                VALUES (?, ?, ?, 15, ?)
                ON CONFLICT(user_id) DO UPDATE SET
                    username = excluded.username,
                    full_name = excluded.full_name
                """,
                (user_id, username or "", full_name or "", now),
            )
            row = conn.execute("SELECT * FROM users WHERE user_id = ?", (user_id,)).fetchone()
            conn.commit()
            return dict(row)

    def craft_item(
        self, user_id: int, cost: int, item_code: str, item_name: str, tier: int
    ) -> tuple[bool, int]:
        now = int(time.time())
        with self._connect() as conn:
            row = conn.execute("SELECT credits FROM users WHERE user_id = ?", (user_id,)).fetchone()
            current = int(row["credits"]) if row else 0
            if current < cost:
                return False, current
            new_credits = current - cost
            conn.execute(
                "UPDATE users SET credits = ? WHERE user_id = ?",
                (new_credits, user_id),
            )
            conn.execute(
                """
                INSERT INTO items (user_id, item_code, item_name, tier, created_at)
                VALUES (?, ?, ?, ?, ?)
                """,
                (user_id, item_code, item_name, tier, now),
            )
            conn.commit()
            return True, new_credits

    def get_items_summary(self, user_id: int) -> list[dict[str, Any]]:
        with self._connect() as conn:
            rows = conn.execute(
                """
                SELECT item_code, item_name, tier, COUNT(*) AS cnt
                FROM items
                WHERE user_id = ?
                GROUP BY item_code, item_name, tier
                ORDER BY tier DESC, cnt DESC, item_name ASC
                """,
                (user_id,),
            ).fetchall()
            return [
                {
                    "code": r["item_code"],
                    "name": r["item_name"],
                    "tier": int(r["tier"]),
                    "count": int(r["cnt"]),
                }
                for r in rows
            ]

    def create_star_order(
        self, user_id: int, pack_code: str, stars_amount: int, credits_granted: int
    ) -> int:
        now = int(time.time())
        with self._connect() as conn:
            cur = conn.execute(
                """
                INSERT INTO star_orders (
                    user_id, pack_code, stars_amount, credits_granted, status, created_at
                )
                VALUES (?, ?, ?, ?, 'pending', ?)
                """,
                (user_id, pack_code, stars_amount, credits_granted, now),
            )
            conn.commit()
            return int(cur.lastrowid)

    def complete_star_order(self, order_id: int, charge_id: str = "") -> tuple[bool, int]:
        with self._connect() as conn:
            row = conn.execute(
                "SELECT user_id, credits_granted, status FROM star_orders WHERE id = ?",
                (order_id,),
            ).fetchone()
            if not row:
                return False, 0
            uid = int(row["user_id"])
            if row["status"] == "paid":
                cur_row = conn.execute(
                    "SELECT credits FROM users WHERE user_id = ?", (uid,)
                ).fetchone()
                return False, int(cur_row["credits"]) if cur_row else 0

            granted = int(row["credits_granted"])
            conn.execute(
                """
                UPDATE star_orders
                SET status = 'paid', tg_payment_charge_id = ?
                WHERE id = ?
                """,
                (charge_id, order_id),
            )
            conn.execute(
                "UPDATE users SET credits = credits + ? WHERE user_id = ?",
                (granted, uid),
            )
            new_bal = conn.execute(
                "SELECT credits FROM users WHERE user_id = ?", (uid,)
            ).fetchone()["credits"]
            conn.commit()
            return True, int(new_bal)

    def get_stats(self) -> tuple[int, int, int]:
        with self._connect() as conn:
            users_cnt = conn.execute("SELECT COUNT(*) AS c FROM users").fetchone()["c"]
            items_cnt = conn.execute("SELECT COUNT(*) AS i FROM items").fetchone()["i"]
            paid_stars = conn.execute(
                "SELECT COALESCE(SUM(stars_amount), 0) AS s FROM star_orders WHERE status = 'paid'"
            ).fetchone()["s"]
            return int(users_cnt), int(items_cnt), int(paid_stars)
