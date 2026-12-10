import re
import sqlite3


class Videos:
    def __init__(self, db):
        self.db = db
        with db:
            db.execute("BEGIN IMMEDIATE")
            db.execute("CREATE TABLE IF NOT EXISTS videos (id TEXT PRIMARY KEY, title TEXT NOT NULL, category TEXT NOT NULL, duration INTEGER NOT NULL)")
            db.execute("CREATE TABLE IF NOT EXISTS video_themes (name TEXT PRIMARY KEY COLLATE NOCASE)")
            db.execute("CREATE TABLE IF NOT EXISTS video_migrations (name TEXT PRIMARY KEY)")
            columns = {row[1] for row in db.execute("PRAGMA table_info(videos)")}
            for name in ("media_file", "filename"):
                if name not in columns:
                    db.execute(f"ALTER TABLE videos ADD COLUMN {name} TEXT")
            migration = "display_themes_v1"
            if not db.execute("SELECT 1 FROM video_migrations WHERE name=?", (migration,)).fetchone():
                db.execute("DELETE FROM video_themes")
                db.executemany("INSERT INTO video_themes(name) VALUES (?)",
                               [(name,) for name in ("隧道展示", "桥梁展示")])
                db.execute("UPDATE videos SET category='隧道展示' WHERE category='隧道建设'")
                db.execute("INSERT INTO video_migrations(name) VALUES (?)", (migration,))

    def themes(self):
        return [row[0] for row in self.db.execute("SELECT name FROM video_themes ORDER BY rowid")]

    def create_theme(self, name):
        if not isinstance(name, str):
            raise ValueError("请输入主题名称")
        name = name.strip()
        if not 1 <= len(name) <= 30 or any(ord(c) < 32 or 127 <= ord(c) <= 159 for c in name):
            raise ValueError("主题名称须为 1–30 个字符，不能包含换行或控制字符")
        try:
            self.db.execute("INSERT INTO video_themes(name) VALUES (?)", (name,))
        except sqlite3.IntegrityError:
            raise ValueError("该主题已存在，请使用其他名称") from None
        return name

    def delete_theme(self, name):
        if not isinstance(name, str) or not name.strip():
            raise ValueError("请输入主题名称")
        row = self.db.execute("SELECT name FROM video_themes WHERE name=?", (name.strip(),)).fetchone()
        if row is None:
            raise ValueError("该主题不存在")
        self.db.execute("DELETE FROM video_themes WHERE name=?", (row[0],))
        return row[0]

    def list(self):
        return [dict(row) for row in self.db.execute("SELECT * FROM videos ORDER BY rowid")]

    def get(self, identifier):
        row = self.db.execute("SELECT * FROM videos WHERE id=?", (identifier,)).fetchone()
        if row is None:
            raise ValueError("片库中找不到该影片")
        return dict(row)

    def change(self, action, data):
        original = data.get("original")
        if action in ("videoEdit", "videoDelete"):
            self.get(original)
        if action == "videoDelete":
            self.db.execute("DELETE FROM videos WHERE id=?", (original,))
            return original
        identifier, title, category = (data[k].strip() for k in ("id", "title", "category"))
        duration = data["duration"]
        if not re.fullmatch(r"[A-Za-z0-9_.-]{1,80}", identifier):
            raise ValueError("影片 ID 限 1–80 个英文字母、数字、点、短横线或下划线")
        if not 1 <= len(title) <= 120 or not 1 <= len(category) <= 60:
            raise ValueError("请输入片名（最多 120 字符）和分类（最多 60 字符）")
        if type(duration) is not int or not 1 <= duration <= 2147483647:
            raise ValueError("总时长须为正整数秒")
        fields = (identifier, title, category, duration)
        try:
            if action == "videoAdd":
                self.db.execute("INSERT INTO videos(id,title,category,duration) VALUES (?,?,?,?)", fields)
            else:
                self.db.execute("UPDATE videos SET id=?,title=?,category=?,duration=? WHERE id=?", (*fields, original))
        except sqlite3.IntegrityError:
            raise ValueError("影片 ID 已存在") from None
        return identifier
