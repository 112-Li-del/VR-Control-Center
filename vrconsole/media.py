import json
import os
import secrets
import shutil
import threading
from pathlib import Path
from socketserver import ThreadingMixIn
from wsgiref.simple_server import WSGIRequestHandler, WSGIServer, make_server

from werkzeug.exceptions import HTTPException
from werkzeug.utils import send_file
from werkzeug.wrappers import Request, Response


class ThreadedServer(ThreadingMixIn, WSGIServer):
    daemon_threads = True


class SilentHandler(WSGIRequestHandler):
    def log_message(self, *args):
        pass


class Media:
    """Private loopback transport. Account permissions are checked again on commit."""

    def __init__(self, folder, auth, videos, lock):
        self.folder = Path(folder) / "media"
        self.folder.mkdir(exist_ok=True)
        self.auth, self.videos, self.lock = auth, videos, lock
        self.ticket = None
        self.previews = {}
        self.server = make_server("127.0.0.1", 0, self.application, ThreadedServer, SilentHandler)
        self.base = f"http://127.0.0.1:{self.server.server_port}"
        threading.Thread(target=self.server.serve_forever, daemon=True).start()
        for path in self.folder.glob("*.part"):
            path.unlink(missing_ok=True)
        self.cleanup()

    def cleanup(self):
        used = {r[0] for r in self.auth.db.execute("SELECT media_file FROM videos WHERE media_file IS NOT NULL")}
        for path in self.folder.iterdir():
            if path.suffix in (".mp4", ".webm") and path.name not in used:
                try:
                    path.unlink()
                except OSError:
                    pass  # An open preview on Windows may still be reading this version.

    def prepare(self, data, token):
        if self.auth.require(token) != "admin":
            raise PermissionError("仅管理员可上传和管理片库")
        suffix = Path(data["filename"]).suffix.lower()
        if suffix not in (".mp4", ".webm"):
            raise ValueError("请选择 MP4 或 WebM 视频")
        size = data["size"]
        if type(size) is not int or size <= 0 or size > shutil.disk_usage(self.folder).free:
            raise ValueError("文件为空或中控电脑磁盘空间不足")
        key = secrets.token_urlsafe(32)
        self.ticket = (key, token, dict(data), suffix)
        return self.base + "/upload/" + key

    def preview_url(self, identifier, token):
        if self.auth.require(token) not in ("admin", "guest"):
            raise PermissionError("当前角色没有视频预览权限")
        row = self.videos.get(identifier)
        if not row["media_file"] or not (self.folder / row["media_file"]).is_file():
            raise ValueError("该影片没有可预览的本地文件")
        used = {r[0] for r in self.auth.db.execute("SELECT media_file FROM videos WHERE media_file IS NOT NULL")}
        self.previews = {key: entry for key, entry in self.previews.items()
                         if entry[0] == token and entry[1] in used}
        for key, entry in self.previews.items():
            if entry == (token, row["media_file"]):
                return self.base + "/preview/" + key
        key = secrets.token_urlsafe(32)
        self.previews[key] = (token, row["media_file"])
        return self.base + "/preview/" + key

    def receive(self, req, key):
        with self.lock:
            if not self.ticket or key != self.ticket[0]:
                raise PermissionError("上传凭据已失效，请重试")
            _, token, data, suffix = self.ticket
            self.ticket = None
            if self.auth.require(token) != "admin":
                raise PermissionError("没有上传权限")
        remaining = data["size"]
        if req.content_length != remaining:
            raise ValueError("文件大小不匹配")
        dest = self.folder / (secrets.token_hex(16) + suffix)
        temp = dest.with_suffix(".part")
        committed = False
        try:
            with temp.open("xb") as out:
                first = True
                while remaining:
                    block = req.stream.read(min(1024 * 1024, remaining))
                    if not block:
                        raise ValueError("上传中断，请重新选择文件")
                    if first:
                        valid = block[4:8] == b"ftyp" if suffix == ".mp4" else block[:4] == bytes.fromhex("1a45dfa3")
                        if not valid:
                            raise ValueError("文件内容与视频格式不符")
                        first = False
                    out.write(block)
                    remaining -= len(block)
            with self.lock:
                if self.auth.require(token) != "admin":
                    raise PermissionError("上传会话已结束")
                with self.auth.db:
                    mode = "videoEdit" if data.get("original") else "videoAdd"
                    identifier = self.videos.change(mode, data)
                    os.replace(temp, dest)
                    self.auth.db.execute("UPDATE videos SET media_file=?,filename=? WHERE id=?",
                                         (dest.name, Path(data["filename"]).name, identifier))
                    self.auth.audit(self.auth.name, "上传影片", identifier)
                committed = True
                self.cleanup()
            return Response('{"ok":true}', mimetype="application/json")
        finally:
            temp.unlink(missing_ok=True)
            if not committed:
                dest.unlink(missing_ok=True)

    def application(self, environ, start_response):
        req = Request(environ)
        key = req.path.rsplit("/", 1)[-1]
        try:
            if req.method == "OPTIONS":
                response = Response(status=204)
            elif req.method == "PUT" and req.path == "/upload/" + key:
                response = self.receive(req, key)
            elif req.method in ("GET", "HEAD") and req.path == "/preview/" + key:
                with self.lock:
                    entry = self.previews.get(key)
                    if not entry:
                        raise PermissionError("预览已失效")
                    token, filename = entry
                    if self.auth.require(token) not in ("admin", "guest"):
                        raise PermissionError("当前角色没有视频预览权限")
                    if not self.auth.db.execute("SELECT 1 FROM videos WHERE media_file=?", (filename,)).fetchone():
                        self.previews.pop(key, None)
                        raise PermissionError("影片已删除或替换，请刷新片库")
                    response = send_file(self.folder / filename, environ, conditional=True)
            else:
                response = Response(status=404)
        except (ValueError, PermissionError, HTTPException, OSError) as exc:
            status = 403 if isinstance(exc, PermissionError) else 400
            response = Response(json.dumps({"error": str(exc)}), status=status, mimetype="application/json")
        response.headers.update({"Access-Control-Allow-Origin":"*", "Access-Control-Allow-Methods":"PUT, GET, HEAD, OPTIONS",
                                 "Access-Control-Allow-Headers":"Content-Type, Range", "Access-Control-Allow-Private-Network":"true",
                                 "Cache-Control":"no-store"})
        return response(environ, start_response)
