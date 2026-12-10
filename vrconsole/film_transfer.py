import hashlib
import json
import re
import threading
import time
import uuid

from websockets.exceptions import ConnectionClosed


class FilmTransfers:
    CHUNK = 128 * 1024
    ACTIVE = {"preparing", "sending", "verifying"}

    def __init__(self):
        self._lock = threading.Lock()
        self._batch = None

    def start(self, film, source, devices, retry=False):
        if not source.is_file() or source.suffix.lower() != ".mp4" or not re.fullmatch(r"[A-Za-z0-9_.-]{1,80}", film["id"]):
            raise ValueError("请选择已上传到中控的 MP4 影片")
        size = source.stat().st_size
        if size <= 0:
            raise ValueError("影片文件为空")
        with self._lock:
            self._expire()
            last = self._batch
            if last and any(job["status"] in self.ACTIVE for job in last["jobs"].values()):
                raise ValueError("正在传输影片，请等待当前任务结束")
            if retry and (not last or last["film"] != film["id"] or last["source"] != source):
                raise ValueError("片源已变化，请重新发起传输")
            jobs = dict(last["jobs"]) if retry else {}
            targets = []
            for name, available, supported, connection in devices:
                if retry and (name not in jobs or jobs[name]["status"] == "done"):
                    continue
                status = "offline" if not available else "upgrade" if not supported else "preparing"
                job = dict(id=uuid.uuid4().hex, status=status, received=0, sent=0,
                           connection=connection, updated=time.monotonic(), error="")
                jobs[name] = job
                if status == "preparing":
                    targets.append(job)
            if not targets:
                raise ValueError("当前没有在线且支持传输的目标头显")
            batch = dict(film=film["id"], title=film["title"], source=source, size=size, jobs=jobs)
            self._batch = batch
        threading.Thread(target=self._offer, args=(batch, targets), daemon=True).start()

    def _offer(self, batch, targets):
        try:
            with batch["source"].open("rb") as stream:
                digest = hashlib.file_digest(stream, "sha256").hexdigest()
        except OSError:
            with self._lock:
                for job in targets:
                    if job["status"] == "preparing":
                        job.update(status="failed", error="无法读取中控片源")
            return
        for job in targets:
            with self._lock:
                if self._batch is not batch or job["status"] != "preparing":
                    continue
                job.update(status="sending", updated=time.monotonic())
            payload = dict(type="film_offer", job=job["id"], content_id=batch["film"],
                           size=batch["size"], sha256=digest)
            try:
                job["connection"].send(json.dumps(payload))
            except (ConnectionClosed, OSError):
                self.disconnected(job["connection"])

    def report(self, name, connection, message):
        with self._lock:
            batch = self._batch
            job = batch["jobs"].get(name) if batch else None
            if not job or job["connection"] is not connection or job["id"] != message.get("job"):
                return None
            if job["status"] not in ("sending", "verifying"):
                return None
            if message["type"] == "film_result":
                status = message.get("status")
                if status == "failed":
                    reason = message.get("reason")
                    job.update(status="failed", error=reason[:100] if isinstance(reason, str) else "头显保存失败")
                elif status == "done":
                    job.update(status="done", received=batch["size"])
                return None
            offset = message.get("offset")
            if type(offset) is not int or offset != job["sent"]:
                job.update(status="failed", error="接收位置不一致")
                return json.dumps(dict(type="film_abort", job=job["id"]))
            job.update(received=offset, updated=time.monotonic())
            if offset == batch["size"]:
                job["status"] = "verifying"
                return None
            try:
                with batch["source"].open("rb") as stream:
                    stream.seek(offset)
                    chunk = stream.read(min(self.CHUNK, batch["size"] - offset))
                if not chunk:
                    raise OSError("empty source chunk")
            except OSError:
                job.update(status="failed", error="中控片源已移除或无法读取")
                return json.dumps(dict(type="film_abort", job=job["id"]))
            job["sent"] += len(chunk)
            return b"VRF1" + job["id"].encode("ascii") + chunk

    def disconnected(self, connection):
        with self._lock:
            if self._batch:
                for job in self._batch["jobs"].values():
                    if job["connection"] is connection and job["status"] in self.ACTIVE:
                        job.update(status="failed", error="头显连接已断开")

    def _expire(self):
        if self._batch:
            now = time.monotonic()
            for job in self._batch["jobs"].values():
                if job["status"] in self.ACTIVE and now - job["updated"] > (600 if job["status"] == "preparing" else 90):
                    job.update(status="failed", error="等待头显超时")

    def snapshot(self):
        with self._lock:
            self._expire()
            if not self._batch:
                return None
            batch = self._batch
            return dict(content_id=batch["film"], title=batch["title"], size=batch["size"],
                        active=any(job["status"] in self.ACTIVE for job in batch["jobs"].values()),
                        devices=[dict(id=name, status=job["status"], received=job["received"], error=job["error"])
                                 for name, job in sorted(batch["jobs"].items())])
