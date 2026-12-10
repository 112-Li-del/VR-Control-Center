import csv
import re
import secrets
import sqlite3
import time
from pathlib import Path

from werkzeug.security import check_password_hash, generate_password_hash


ROLES = ("admin", "guest")
MAX_FAILURES = 5
LOCK_SECONDS = 15 * 60


class LoginLocked(ValueError):
    def __init__(self, locked_until):
        super().__init__("安全告警：登录失败次数达到上限，账号已锁定。请等待自动解锁，或联系管理员解除锁定。")
        self.locked_until = locked_until


class Accounts:
    """The caller serializes bridge operations for this single-window application."""

    def __init__(self, directory):
        self.directory = Path(directory)
        self.directory.mkdir(parents=True, exist_ok=True)
        self.db = sqlite3.connect(self.directory / "accounts.sqlite3", check_same_thread=False)
        self.db.row_factory = sqlite3.Row
        self.db.executescript("""
            CREATE TABLE IF NOT EXISTS users (
                name TEXT PRIMARY KEY COLLATE NOCASE, digest TEXT NOT NULL,
                role TEXT NOT NULL, failures INTEGER NOT NULL DEFAULT 0,
                locked_until REAL NOT NULL DEFAULT 0);
            CREATE TABLE IF NOT EXISTS audit (
                id INTEGER PRIMARY KEY, stamp TEXT DEFAULT (datetime('now','localtime')),
                actor TEXT NOT NULL, action TEXT NOT NULL, target TEXT NOT NULL);
        """)
        with self.db:
            self.db.execute("UPDATE users SET role='guest' WHERE role='operator'")
        self.token = None
        self.name = None

    def audit(self, actor, action, target=""):
        self.db.execute("INSERT INTO audit(actor,action,target) VALUES(?,?,?)",
                        (actor, action, target))

    def empty(self):
        return self.db.execute("SELECT 1 FROM users LIMIT 1").fetchone() is None

    def add(self, name, password, role):
        if not isinstance(name, str) or not re.fullmatch(r"[\w.-]{1,40}", name) or name.startswith(("-", ".")):
            raise ValueError("账号限 1–40 个字母、数字、汉字、下划线、点或短横线，以字母、数字、汉字或下划线开头")
        if not isinstance(password, str) or not 6 <= len(password) <= 128:
            raise ValueError("密码长度须为 6–128 个字符")
        if role not in ROLES:
            raise ValueError("角色无效")
        try:
            self.db.execute("INSERT INTO users(name,digest,role) VALUES(?,?,?)",
                            (name, generate_password_hash(password), role))
        except sqlite3.IntegrityError:
            raise ValueError("账号已存在") from None

    def login(self, name, password, role):
        if role not in ROLES:
            raise ValueError("请选择有效的登录角色")
        if not isinstance(name, str) or not isinstance(password, str):
            raise ValueError("请输入账号和密码")
        name = name.strip()
        row = self.db.execute("SELECT * FROM users WHERE name=?", (name,)).fetchone()
        now = time.time()
        if row and row["locked_until"] > now:
            raise LoginLocked(row["locked_until"])
        if not row or len(password) > 128 or not check_password_hash(row["digest"], password) or row["role"] != role:
            locked = False
            with self.db:
                if row:
                    failures = 1 if row["locked_until"] else row["failures"] + 1
                    locked = failures >= MAX_FAILURES
                    self.db.execute("UPDATE users SET failures=?, locked_until=? WHERE name=?",
                                    (failures, now + LOCK_SECONDS if locked else 0, row["name"]))
                self.audit(name[:40], "账号锁定" if locked else "登录失败")
            if locked:
                raise LoginLocked(now + LOCK_SECONDS)
            raise ValueError("账号、密码或角色不匹配；连续失败 5 次将锁定 15 分钟")
        with self.db:
            self.db.execute("UPDATE users SET failures=0,locked_until=0 WHERE name=?", (row["name"],))
            self.audit(row["name"], "登录")
        self.name = row["name"]
        self.token = secrets.token_urlsafe(32)
        return dict(name=self.name, role=row["role"], token=self.token)

    def require(self, token):
        if not self.token or not isinstance(token, str) or not secrets.compare_digest(token, self.token):
            raise PermissionError("请登录")
        row = self.db.execute("SELECT role FROM users WHERE name=?", (self.name,)).fetchone()
        if not row or row["role"] not in ROLES:
            raise PermissionError("账号已失效，请重新登录")
        return row["role"]

    def manage(self, action, data):
        if self.require(self.token) != "admin":
            raise ValueError("仅管理员可管理账号和操作日志")
        name = data.get("name", "").strip()
        with self.db:
            if action == "users":
                return [dict(r) for r in self.db.execute(
                    "SELECT name,role,locked_until FROM users ORDER BY name")]
            if action == "create":
                self.add(name, data["password"], data.get("role"))
            elif action in ("delete", "unlock", "reset", "edit"):
                self.db.execute("BEGIN IMMEDIATE")
                row = self.db.execute("SELECT name,role FROM users WHERE name=?", (name,)).fetchone()
                if not row:
                    raise ValueError("账号不存在")
                new_role = data.get("role", row["role"])
                if action == "edit" and new_role not in ROLES:
                    raise ValueError("角色无效")
                if row["role"] == "admin" and (action == "delete" or action == "edit" and new_role != "admin"):
                    if self.db.execute("SELECT COUNT(*) FROM users WHERE role='admin'").fetchone()[0] <= 1:
                        raise ValueError("须保留至少一位管理员")
                if action == "edit" and self.name == row["name"] and new_role != row["role"]:
                    raise ValueError("无法更改当前登录账号的角色")
                if action == "delete":
                    if self.name == row["name"]:
                        raise ValueError("无法删除当前登录账号")
                    self.db.execute("DELETE FROM users WHERE name=?", (row["name"],))
                else:
                    if action == "edit":
                        self.db.execute("UPDATE users SET role=? WHERE name=?", (new_role, row["name"]))
                    if action == "reset" or action == "edit" and data.get("password"):
                        pwd = data["password"]
                        if not isinstance(pwd, str) or not 6 <= len(pwd) <= 128:
                            raise ValueError("密码长度须为 6–128 个字符")
                        self.db.execute("UPDATE users SET digest=? WHERE name=?",
                                        (generate_password_hash(pwd), row["name"]))
                    if action != "edit" or data.get("password"):
                        self.db.execute("UPDATE users SET failures=0,locked_until=0 WHERE name=?", (row["name"],))
            elif action == "logs":
                return [dict(r) for r in self._logs(data, limited=True)]
            elif action == "export":
                path = self.directory / ("操作日志-" + str(time.time_ns()) + ".csv")
                with path.open("x", encoding="utf-8-sig", newline="") as out:
                    writer = csv.writer(out)
                    writer.writerow(("时间", "操作人", "动作", "对象"))
                    for row in self._logs(data):
                        writer.writerow(["'"+v if v.lstrip().startswith(("=", "+", "-", "@")) or v.startswith(("\t","\r","\n")) else v for v in row])
                self.audit(self.name, "导出日志")
                return str(path)
            else:
                raise ValueError("未知操作")
            self.audit(self.name, {"create":"新增账号","edit":"编辑账号","unlock":"解除锁定","reset":"重设密码","delete":"删除账号"}[action], name)

    def _logs(self, data, limited=False):
        clauses, values = [], []
        for field, expression in (("actor", "actor=? COLLATE NOCASE"), ("start", "date(stamp)>=?"), ("end", "date(stamp)<=?")):
            if data.get(field):
                clauses.append(expression)
                values.append(data[field])
        if data.get("start") and data.get("end") and data["start"] > data["end"]:
            raise ValueError("开始日期不能晚于结束日期")
        sql = "SELECT stamp,actor,action,target FROM audit"
        if clauses:
            sql += " WHERE " + " AND ".join(clauses)
        return self.db.execute(sql + (" ORDER BY id DESC LIMIT 100" if limited else " ORDER BY id"), values)
