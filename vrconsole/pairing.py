import re
import secrets
import sqlite3
from contextlib import closing
from pathlib import Path


def load_pairing_code(directory, initial_code=None):
    if initial_code is not None and not re.fullmatch(r"[A-Za-z0-9_-]{16}", initial_code):
        raise ValueError("头显配对码格式无效")

    directory = Path(directory)
    directory.mkdir(parents=True, exist_ok=True)
    with closing(sqlite3.connect(directory / "accounts.sqlite3")) as db, db:
        db.execute("BEGIN IMMEDIATE")
        db.execute("""
            CREATE TABLE IF NOT EXISTS headset_pairing (
                id INTEGER PRIMARY KEY CHECK (id = 1),
                code TEXT NOT NULL
            )
        """)
        saved = db.execute("SELECT code FROM headset_pairing WHERE id = 1").fetchone()
        if saved is not None:
            if not re.fullmatch(r"[A-Za-z0-9_-]{16}", saved[0]):
                raise ValueError("已保存的头显配对码格式无效")
            return saved[0]
        code = initial_code if initial_code is not None else secrets.token_urlsafe(12)
        db.execute("INSERT INTO headset_pairing (id, code) VALUES (1, ?)", (code,))
        return code
