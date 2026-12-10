import json
import threading
import time
import uuid

from websockets.exceptions import ConnectionClosed


def clock_ms():
    return time.monotonic_ns() // 1_000_000


class SyncPlayback:
    ACTIVE = {"checking", "preparing", "scheduled"}

    def __init__(self):
        self._lock = threading.RLock()
        self._run = None
        self._timer = None

    def _send(self, socket, **message):
        try:
            socket.send(json.dumps(message))
            return True
        except (ConnectionClosed, OSError):
            return False

    def _deadline(self, run, seconds):
        if self._timer:
            self._timer.cancel()
        self._timer = threading.Timer(seconds, self._timeout, (run, run["phase"]))
        self._timer.daemon = True
        self._timer.start()

    def _timeout(self, run, phase):
        with self._lock:
            if self._run is run and run["phase"] == phase:
                waiting = [name for name, row in run["devices"].items() if row["state"] != phase + "_done"]
                self.cancel("等待头显超时：" + "、".join(waiting))

    def start(self, film, sockets):
        with self._lock:
            if self._run and self._run["phase"] in self.ACTIVE:
                raise ValueError("已有同步切片任务正在进行")
            run = dict(job=uuid.uuid4().hex, content_id=film["id"], title=film["title"], phase="checking", error="",
                       devices={name: dict(socket=socket, state="waiting") for name, socket in sockets.items()})
            self._run = run
            self._deadline(run, 10)
            for name, row in run["devices"].items():
                if not self._send(row["socket"], type="sync_check", job=run["job"], content_id=film["id"]):
                    self.cancel(f"{name} 已断开连接")
                    break

    def report(self, name, socket, message):
        with self._lock:
            run = self._run
            row = run["devices"].get(name) if run else None
            if not row or row["socket"] is not socket or run["job"] != message.get("job") or run["phase"] not in self.ACTIVE:
                return
            phase = run["phase"]
            kind = message.get("type")
            if kind == "sync_failed":
                reason = message.get("reason")
                detail = reason[:80] if isinstance(reason, str) and reason else "准备失败"
                self.cancel(f"{name}：{detail}")
                return
            expected = {"checking": "sync_checked", "preparing": "sync_ready", "scheduled": "sync_started"}
            if kind != expected[phase] or row["state"] == phase + "_done":
                return
            if phase == "checking":
                client_ms = message.get("client_ms")
                if type(client_ms) is not int or not 0 <= client_ms <= (1 << 53):
                    self.cancel(f"{name} 的同步时钟无效")
                    return
                if not self._send(socket, type="sync_clock", job=run["job"], client_ms=client_ms, server_ms=clock_ms()):
                    self.cancel(f"{name} 已断开连接")
                    return
            row["state"] = phase + "_done"
            if not all(device["state"] == phase + "_done" for device in run["devices"].values()):
                return
            if phase == "scheduled":
                run["phase"] = "playing"
                self._timer.cancel()
                return
            preparing = phase == "checking"
            run["phase"] = "preparing" if preparing else "scheduled"
            self._deadline(run, 20 if preparing else 6)
            instruction = dict(type="sync_prepare" if preparing else "sync_start", job=run["job"])
            if not preparing:
                instruction["start_ms"] = clock_ms() + 1200
            for device, entry in run["devices"].items():
                if not self._send(entry["socket"], **instruction):
                    self.cancel(f"{device} 已断开连接")
                    return

    def disconnected(self, name, socket):
        with self._lock:
            run = self._run
            row = run["devices"].get(name) if run else None
            if row and row["socket"] is socket:
                self.cancel(f"{name} 已断开连接")

    def cancel(self, reason):
        with self._lock:
            run = self._run
            if not run or run["phase"] not in self.ACTIVE:
                return
            run.update(phase="failed", error=reason)
            self._timer.cancel()
            for row in run["devices"].values():
                self._send(row["socket"], type="sync_abort", job=run["job"])

    def snapshot(self):
        with self._lock:
            run = self._run
            if not run:
                return None
            return dict(job=run["job"], content_id=run["content_id"], targets=list(run["devices"]),
                        title=run["title"], phase=run["phase"], error=run["error"],
                        count=len(run["devices"]), active=run["phase"] in self.ACTIVE)
