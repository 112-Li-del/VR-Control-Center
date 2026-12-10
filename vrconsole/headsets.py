import re
import sqlite3
from contextlib import closing


class Headsets:
    def __init__(self, database):
        self.database = database
        with closing(self.connect()) as db, db:
            db.execute("""CREATE TABLE IF NOT EXISTS headsets (
                id TEXT PRIMARY KEY COLLATE NOCASE,
                paired INTEGER NOT NULL DEFAULT 0,
                serial TEXT UNIQUE
            )""")
            db.execute("CREATE TABLE IF NOT EXISTS retired_headsets (id TEXT PRIMARY KEY COLLATE NOCASE)")

    def connect(self):
        return sqlite3.connect(self.database)

    def all(self):
        with closing(self.connect()) as db:
            return db.execute("SELECT id, paired FROM headsets ORDER BY id").fetchall()

    def add(self):
        with closing(self.connect()) as db, db:
            db.execute("BEGIN IMMEDIATE")
            occupied = {row[0].upper() for row in db.execute("SELECT id FROM headsets UNION SELECT id FROM retired_headsets")}
            number = 1
            while f"VR-{number:02d}" in occupied:
                number += 1
            device_id = f"VR-{number:02d}"
            db.execute("INSERT INTO headsets(id) VALUES (?)", (device_id,))
            return device_id

    def seen(self, device_id):
        with closing(self.connect()) as db, db:
            db.execute("BEGIN IMMEDIATE")
            if db.execute("SELECT 1 FROM retired_headsets WHERE id=?", (device_id,)).fetchone():
                return None
            db.execute("""INSERT INTO headsets(id, paired) VALUES (?, 1)
                          ON CONFLICT(id) DO UPDATE SET paired=1""", (device_id,))
            return db.execute("SELECT id FROM headsets WHERE id=?", (device_id,)).fetchone()[0]

    def remove(self, device_id):
        with closing(self.connect()) as db, db:
            db.execute("BEGIN IMMEDIATE")
            entry = db.execute("SELECT id, paired, serial FROM headsets WHERE id=?", (device_id,)).fetchone()
            if entry is None:
                raise ValueError("设备已移除或不存在")
            name, paired, serial = entry
            if paired or serial:
                db.execute("INSERT INTO retired_headsets(id) VALUES (?)", (name,))
            db.execute("DELETE FROM headsets WHERE id=?", (name,))
            return name

    def bind_usb(self, device_id, serial):
        if not isinstance(device_id, str) or not re.fullmatch(r"VR-[0-9]{2,}", device_id):
            raise ValueError("请选择已添加的头显编号")
        with closing(self.connect()) as db, db:
            db.execute("BEGIN IMMEDIATE")
            row = db.execute("SELECT serial FROM headsets WHERE id=?", (device_id,)).fetchone()
            if row is None:
                raise ValueError("请先添加设备")
            if row[0] and row[0] != serial:
                raise ValueError(f"{device_id} 已绑定另一台头显")
            owner = db.execute("SELECT id FROM headsets WHERE serial=?", (serial,)).fetchone()
            if owner and owner[0] != device_id:
                raise ValueError(f"这台头显已绑定为 {owner[0]}")
            db.execute("UPDATE headsets SET serial=? WHERE id=?", (serial, device_id))
